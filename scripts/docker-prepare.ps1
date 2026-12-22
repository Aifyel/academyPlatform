# Docker preparation shared by the installer and the launcher.
# Docker is needed only for the PostgreSQL laboratories; Go code runs with
# the toolchain installed on the user's own machine. Mirrors the
# application's own endpoint rules: a local unix/npipe endpoint only,
# DOCKER_HOST and DOCKER_CONTEXT must not both be set, every probe is
# time-bounded, and the PostgreSQL image is pulled only after an explicit
# confirmation (or -Yes). Containers created here are one-off --rm smoke
# checks; the application itself creates and removes its PostgreSQL
# laboratory containers.
$script:AcademyDockerImages = @('postgres:17')

function Get-AcademyDockerCommand {
  $command = Get-Command docker.exe -ErrorAction SilentlyContinue
  if (-not $command) { $command = Get-Command docker -ErrorAction SilentlyContinue }
  return $command
}

function Invoke-AcademyDockerProbe {
  param(
    [string]$DockerPath,
    [string]$ArgumentString,
    [int]$TimeoutMs = 5000
  )
  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $DockerPath
    $psi.Arguments = $ArgumentString
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $psi
    [void]$process.Start()
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit($TimeoutMs)) {
      try { $process.Kill() } catch { }
      try { $process.WaitForExit() } catch { }
      return [pscustomobject]@{ ExitCode = -1; TimedOut = $true; StdOut = ''; StdErr = 'timeout' }
    }
    try { $process.WaitForExit() } catch { }
    $stdout = ''; $stderr = ''
    try { $stdout = $stdoutTask.Result } catch { }
    try { $stderr = $stderrTask.Result } catch { }
    return [pscustomobject]@{ ExitCode = $process.ExitCode; TimedOut = $false; StdOut = [string]$stdout; StdErr = [string]$stderr }
  } catch {
    return [pscustomobject]@{ ExitCode = -1; TimedOut = $false; StdOut = ''; StdErr = $_.Exception.Message }
  }
}

function Test-AcademyDocker {
  param([int]$TimeoutMs = 5000)
  $dockerCommand = Get-AcademyDockerCommand
  if (-not $dockerCommand) {
    return [pscustomobject]@{ Available = $false; DockerPath = ''; Endpoint = ''; Version = ''; Reason = 'Docker CLI не найден. Для PostgreSQL нужен Docker Desktop.' }
  }
  $dockerPath = $dockerCommand.Source
  if ($env:DOCKER_HOST -and $env:DOCKER_CONTEXT) {
    return [pscustomobject]@{ Available = $false; DockerPath = $dockerPath; Endpoint = ''; Version = ''; Reason = 'Одновременно заданы DOCKER_HOST и DOCKER_CONTEXT. Выберите одно локальное подключение.' }
  }
  $endpoint = $env:DOCKER_HOST
  if (-not $endpoint) {
    $contextProbe = Invoke-AcademyDockerProbe -DockerPath $dockerPath -ArgumentString 'context inspect' -TimeoutMs $TimeoutMs
    if ($contextProbe.ExitCode -ne 0 -or $contextProbe.TimedOut) {
      return [pscustomobject]@{ Available = $false; DockerPath = $dockerPath; Endpoint = ''; Version = ''; Reason = 'Не удалось определить локальный endpoint Docker (docker context inspect).' }
    }
    try {
      $parsed = $contextProbe.StdOut | ConvertFrom-Json
      $endpoint = @($parsed)[0].Endpoints.docker.Host
    } catch {
      $endpoint = ''
    }
    if (-not $endpoint) {
      return [pscustomobject]@{ Available = $false; DockerPath = $dockerPath; Endpoint = ''; Version = ''; Reason = 'Локальный endpoint Docker не найден в контексте.' }
    }
  }
  if ($endpoint -notmatch '^(npipe://|unix://)') {
    return [pscustomobject]@{ Available = $false; DockerPath = $dockerPath; Endpoint = [string]$endpoint; Version = ''; Reason = 'Выбран нелокальный endpoint Docker; подключение пропущено.' }
  }
  $info = Invoke-AcademyDockerProbe -DockerPath $dockerPath -ArgumentString "--host $endpoint info --format {{.ServerVersion}}" -TimeoutMs $TimeoutMs
  if ($info.ExitCode -ne 0 -or $info.TimedOut) {
    return [pscustomobject]@{ Available = $false; DockerPath = $dockerPath; Endpoint = [string]$endpoint; Version = ''; Reason = 'Docker daemon не ответил вовремя. Запустите Docker Desktop и повторите.' }
  }
  $version = ([string]$info.StdOut).Trim()
  return [pscustomobject]@{ Available = $true; DockerPath = $dockerPath; Endpoint = [string]$endpoint; Version = $version; Reason = '' }
}

function Ensure-AcademyDockerImages {
  param(
    [string]$DockerPath,
    [string]$Endpoint,
    [switch]$AssumeYes
  )
  $results = @{}
  foreach ($image in $script:AcademyDockerImages) {
    $inspect = Invoke-AcademyDockerProbe -DockerPath $DockerPath -ArgumentString "--host $Endpoint image inspect $image" -TimeoutMs 10000
    if ($inspect.ExitCode -eq 0 -and -not $inspect.TimedOut) {
      Write-Host "Docker образ уже доступен: $image"
      $results[$image] = 'present'
      continue
    }
    $confirmed = $AssumeYes.IsPresent
    if (-not $confirmed) {
      $answer = Read-Host "Docker образ $image не найден. Скачать его сейчас (нужен интернет, тег может измениться)? [y/N]"
      $confirmed = $answer -match '^[yYдД]$'
    }
    if (-not $confirmed) {
      Write-Host "Образ $image не загружен; приложение предложит загрузку при первом использовании."
      $results[$image] = 'skipped'
      continue
    }
    Write-Host "Загружаю Docker образ $image..."
    & $DockerPath --host $Endpoint pull $image
    if ($LASTEXITCODE -eq 0) {
      Write-Host "Docker образ загружен: $image"
      $results[$image] = 'pulled'
    } else {
      Write-Host "Не удалось загрузить Docker образ $image. Проверьте интернет и Docker Desktop; приложение предложит загрузку позже."
      $results[$image] = 'failed'
    }
  }
  return $results
}

function Test-AcademyDockerContainers {
  param(
    [string]$DockerPath,
    [string]$Endpoint
  )
  foreach ($image in $script:AcademyDockerImages) {
    $inspect = Invoke-AcademyDockerProbe -DockerPath $DockerPath -ArgumentString "--host $Endpoint image inspect $image" -TimeoutMs 10000
    if ($inspect.ExitCode -ne 0 -or $inspect.TimedOut) { continue }
    $args = "--host $Endpoint run --rm --pull=never --entrypoint postgres $image --version"
    $probe = Invoke-AcademyDockerProbe -DockerPath $DockerPath -ArgumentString $args -TimeoutMs 30000
    if ($probe.ExitCode -eq 0 -and -not $probe.TimedOut) {
      Write-Host "Проверка контейнера пройдена: $image (одноразовый контейнер создан и удалён)"
    } else {
      Write-Host "Проверка контейнера для $image не пройдена. Основные функции приложения это не блокирует; подробности позже покажет интерфейс при первом использовании Docker."
    }
  }
}
