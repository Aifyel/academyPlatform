# Installs the portable Academy program next to this installer. The downloaded
# GoBackendAcademy-Setup.zip holds everything for installation in this
# installer folder and the runtime payload in a sibling program folder;
# after unpacking, running Install-Academy.cmd here (or the delivery root
# Start-Academy.cmd) creates a GoBackendAcademy subfolder containing only
# the files the service needs to run. Legacy flat archives (program files
# at the archive root) are still accepted.
# No Node.js is required on a clean machine. Runtime data and logs are kept
# next to the installed program in a sibling "data" folder (in this
# installer's own directory by default); installations are refused inside the
# old %LOCALAPPDATA%\GoBackendAcademy data folder, inside the future data
# folder, or inside the source.
param(
  [string]$Destination = '',
  [string]$Source = '',
  [switch]$Launch,
  [switch]$NoShortcut,
  [switch]$SkipCheck,
  [switch]$SkipDocker,
  [switch]$Yes
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$DockerHelper = Join-Path $PSScriptRoot 'docker-prepare.ps1'
if (Test-Path -LiteralPath $DockerHelper -PathType Leaf) { . $DockerHelper }

$DeliveryRoot = Split-Path -Parent $PSScriptRoot
if (-not $Source) { $Source = $DeliveryRoot }
$Source = [System.IO.Path]::GetFullPath($Source)
# Packed delivery layout: установка лежит рядом с папкой program; плоская
# (легаси) поставка и папка исходников держат программу прямо в $Source.
$PackedProgram = Join-Path $Source 'program'
$HasPackedProgram = Test-Path -LiteralPath (Join-Path $PackedProgram 'portable.json') -PathType Leaf
$SourceProgram = $Source
if ($HasPackedProgram) { $SourceProgram = $PackedProgram }
$destinationGiven = [bool]$Destination
$DefaultDestination = [System.IO.Path]::GetFullPath((Join-Path $Source 'GoBackendAcademy').TrimEnd('\'))
if (-not $Destination) { $Destination = $DefaultDestination }
$Destination = [System.IO.Path]::GetFullPath($Destination.TrimEnd('\'))
$isDefaultDestination = $Destination -eq $DefaultDestination
$DataDirectory = Join-Path $env:LOCALAPPDATA 'GoBackendAcademy'

function Test-SameOrInside([string]$Parent, [string]$Child) {
  $p = $Parent.TrimEnd('\') + '\'
  return $Child -eq $Parent -or $Child.StartsWith($p, [System.StringComparison]::OrdinalIgnoreCase)
}
function New-AcademyShortcut([string]$TargetDirectory) {
  $Desktop = [Environment]::GetFolderPath('Desktop')
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut((Join-Path $Desktop 'Go Backend Academy.lnk'))
  $shortcut.TargetPath = Join-Path $TargetDirectory 'Start-Academy.cmd'
  $shortcut.WorkingDirectory = $TargetDirectory
  $shortcut.Description = 'Локальное приложение Go Backend Academy'
  $shortcut.Save()
  Write-Host 'Ярлык создан на рабочем столе.'
}
function Confirm-Shortcut {
  if ($NoShortcut) { return $false }
  if ($Yes.IsPresent) { return $true }
  $answer = Read-Host 'Создать ярлык «Go Backend Academy» на рабочем столе? [y/N]'
  return ($answer -match '^[yYдД]$')
}
function Prepare-AcademyDocker {
  if ($SkipDocker) { Write-Host 'Подготовка Docker пропущена (-SkipDocker).'; return }
  if (-not (Get-Command Test-AcademyDocker -ErrorAction SilentlyContinue)) { Write-Host 'Подготовка Docker пропущена: не найден docker-prepare.ps1 рядом с установщиком.'; return }
  try {
    $docker = Test-AcademyDocker
    if (-not $docker.Available) {
      Write-Host "Docker сейчас недоступен: $($docker.Reason) Установка продолжается; для чтения материалов и локального Go Docker не нужен, а PostgreSQL заработает после запуска Docker Desktop."
      return
    }
    Write-Host "Docker доступен: $($docker.Endpoint)"
    Ensure-AcademyDockerImages -DockerPath $docker.DockerPath -Endpoint $docker.Endpoint -AssumeYes:($Yes.IsPresent) | Out-Null
    Test-AcademyDockerContainers -DockerPath $docker.DockerPath -Endpoint $docker.Endpoint | Out-Null
  } catch {
    Write-Host "Подготовка Docker не завершена: $($_.Exception.Message) Установка продолжается."
  }
}

if (Test-SameOrInside $DataDirectory $Destination) {
  throw 'Каталог установки находится в старой папке данных академии. Выберите другой каталог (-Destination): данные и программа хранятся отдельно.'
}
$FutureData = Join-Path (Split-Path -Parent $Destination) 'data'
if (Test-SameOrInside $FutureData $Destination) {
  throw 'Каталог установки находится в папке данных академии. Выберите другой каталог (-Destination): данные и программа хранятся отдельно.'
}

# Running the installer from an already installed program: nothing to copy.
$sourceIsProgram = (-not $HasPackedProgram) -and (Test-Path -LiteralPath (Join-Path $Source 'portable.json') -PathType Leaf)
if ($isDefaultDestination -and $sourceIsProgram -and (Test-SameOrInside $Source $Destination)) {
  Write-Host "Программа уже установлена в этом каталоге: $Source"
  Prepare-AcademyDocker
  if (Confirm-Shortcut) { New-AcademyShortcut $Source }
  if ($Launch) { Start-Process (Join-Path $Source 'Start-Academy.cmd') }
  else { Write-Host 'Запуск: Start-Academy.cmd в этом каталоге (http://127.0.0.1:3001).' }
  return
}
if ((Test-SameOrInside $Source $Destination) -and -not $isDefaultDestination) {
  throw 'Каталог установки не должен находиться внутри папки установщика, кроме штатной подпапки GoBackendAcademy. Укажите -Destination вне источника или не задавайте -Destination.'
}
if (Test-SameOrInside $Destination $Source) {
  throw 'Источник не должен находиться внутри каталога установки.'
}
if (Test-Path -LiteralPath $Destination) {
  $existing = @(Get-ChildItem -LiteralPath $Destination -Force -ErrorAction SilentlyContinue)
  if ($existing.Count -gt 0) { throw "Каталог уже существует и не пуст: $Destination. Установка не перезаписывает программы; выберите другой каталог или удалите старый вручную после остановки приложения." }
}

$staging = $null
$deliveryStaging = $null
try {
  $programSource = Join-Path $SourceProgram 'portable.json'
  $archive = Join-Path $Source 'GoBackendAcademy-Setup.zip'
  if (-not (Test-Path -LiteralPath $programSource -PathType Leaf) -and -not (Test-Path -LiteralPath $archive -PathType Leaf)) {
    $looksLikeSource = (Test-Path -LiteralPath (Join-Path $Source 'package.json') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $Source 'server\index.js') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $Source 'src\main.jsx') -PathType Leaf)
    if ($looksLikeSource) {
      # Файлы для установки уже лежат в этой папке исходников: собираем переносимую
      # программу прямо из них установленным Node.js, отдельный архив не нужен.
      $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
      if (-not $nodeCommand) { throw 'Для установки из папки исходников нужен Node.js 22.13 или новее (с npm): без него собрать встроенный runtime не из чего. Установите Node.js с официального сайта либо положите рядом с Install-Academy.cmd собранный GoBackendAcademy-Setup.zip и повторите запуск.' }
      $installFromSource = Join-Path $Source 'scripts\install-from-source.js'
      if (-not (Test-Path -LiteralPath $installFromSource -PathType Leaf)) { throw 'В папке исходников нет scripts\install-from-source.js. Повторите установку из полной папки исходного кода или положите рядом с Install-Academy.cmd собранный GoBackendAcademy-Setup.zip.' }
      Write-Host 'Источник: папка исходного кода. Собираю переносимую программу из файлов в этой папке (нужен интернет для лицензии Node.js и зависимостей)...'
      $sourceArgs = @($installFromSource, '--source', $Source, '--destination', $Destination)
      if ($SkipCheck) { $sourceArgs += '--skip-verify' }
      & $nodeCommand.Source @sourceArgs
      if ($LASTEXITCODE -ne 0) { throw 'Сборка программы из исходников не завершена (подробности выше). Установка отменена, целевой каталог не создан.' }
      Write-Host "Программа установлена рядом с установщиком: $Destination"
      Prepare-AcademyDocker
      if (Confirm-Shortcut) { New-AcademyShortcut $Destination }
      if ($Launch) { Start-Process (Join-Path $Destination 'Start-Academy.cmd') }
      else { Write-Host 'Запуск: Start-Academy.cmd в установленной папке (http://127.0.0.1:3001).' }
      return
    }
    throw 'Рядом с установщиком не найдены ни программа (portable.json), ни архив GoBackendAcademy-Setup.zip. Распакуйте скачанный установщик полностью или укажите -Source.'
  }

  $parent = Split-Path -Parent $Destination
  New-Item -ItemType Directory -Force -Path $parent | Out-Null
  $staging = Join-Path $parent ('.academy-install-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $staging | Out-Null

  if (Test-Path -LiteralPath $programSource -PathType Leaf) {
    Write-Host 'Источник: файлы программы рядом с установщиком. Проверка и копирование в соседнюю папку...'
    $items = Get-ChildItem -LiteralPath $SourceProgram -Force | Where-Object {
      $_.FullName -ne $Destination -and $_.FullName -ne $staging
    }
    foreach ($item in $items) { Copy-Item -LiteralPath $item.FullName -Destination $staging -Recurse -Force }
  } else {
    Write-Host 'Источник: архив GoBackendAcademy-Setup.zip. Распаковка во временный каталог поставки...'
    $deliveryStaging = Join-Path $parent ('.academy-delivery-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $deliveryStaging | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($archive, $deliveryStaging)
    $extractedProgram = $deliveryStaging
    if (Test-Path -LiteralPath (Join-Path $deliveryStaging 'program\portable.json') -PathType Leaf) { $extractedProgram = Join-Path $deliveryStaging 'program' }
    $items = Get-ChildItem -LiteralPath $extractedProgram -Force
    foreach ($item in $items) { Copy-Item -LiteralPath $item.FullName -Destination $staging -Recurse -Force }
  }

  # Verify the unpacked program before anything reaches the destination.
  if (Test-Path -LiteralPath (Join-Path $staging 'BUILD_INCOMPLETE.txt')) {
    throw 'Незавершённая сборка (BUILD_INCOMPLETE.txt). Используйте другой комплект поставки.'
  }
  $manifestPath = Join-Path $staging 'portable.json'
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'В поставке отсутствует portable.json.' }
  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.format -ne 'go-backend-academy-portable') { throw 'Некорректный portable.json поставки.' }
  $engine = if ($manifest.engine -eq 'go') { 'go' } else { 'node' }
  $bundledNode = Join-Path $staging 'runtime\node.exe'
  if (-not (Test-Path -LiteralPath $bundledNode -PathType Leaf)) { throw 'В поставке отсутствует встроенный runtime (runtime\node.exe).' }
  $actualHash = (Get-FileHash -LiteralPath $bundledNode -Algorithm SHA256).Hash.ToLowerInvariant()
  $expectedHash = if ($engine -eq 'go') { [string]$manifest.binarySha256 } else { [string]$manifest.nodeSha256 }
  $engineLabel = if ($engine -eq 'go') { 'Встроенный backend (academy.exe)' } else { 'Встроенный Node.js' }
  if ($actualHash -ne $expectedHash.ToLowerInvariant()) {
    throw "$engineLabel не совпадает с portable.json. Комплект повреждён или подменён; установка отменена."
  }

  if (-not $SkipCheck) {
    Write-Host 'Проверка программы (временные данные, без ваших файлов)...'
    $checkScript = Join-Path $PSScriptRoot 'check-installation.js'
    if (-not (Test-Path -LiteralPath $checkScript -PathType Leaf)) { $checkScript = Join-Path $staging 'scripts\check-installation.js' }
    if (-not (Test-Path -LiteralPath $checkScript -PathType Leaf)) { throw 'В поставке отсутствует check-installation.js рядом с установщиком. Установка отменена, целевой каталог не создан.' }
    if ($engine -eq 'go') {
      # Go-сборка проверяет себя сама собственным --check: Node.js на целевой машине не нужен.
      $check = Start-Process -FilePath $bundledNode -ArgumentList '--check' -WorkingDirectory $staging -NoNewWindow -Wait -PassThru
    } else {
      $check = Start-Process -FilePath $bundledNode -ArgumentList @($checkScript, '--full', '--root', $staging) -WorkingDirectory $staging -NoNewWindow -Wait -PassThru
    }
    if ($check.ExitCode -ne 0) { throw 'Локальная проверка программы не пройдена. Установка отменена, целевой каталог не создан.' }
  }

  if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Force }
  Move-Item -LiteralPath $staging -Destination $Destination
  $staging = $null
  Write-Host "Программа установлена рядом с установщиком: $Destination"
  Write-Host 'Папку поставки (installer и program) после проверки можно удалить: установлена только сервисная программа, данные академии хранятся отдельно и не пострадают.'
  Prepare-AcademyDocker

  if (Confirm-Shortcut) { New-AcademyShortcut $Destination }

  if ($Launch) {
    Start-Process (Join-Path $Destination 'Start-Academy.cmd')
  } else {
    Write-Host 'Запуск: Start-Academy.cmd в установленной папке (http://127.0.0.1:3001).'
  }
} finally {
  if ($staging -and (Test-Path -LiteralPath $staging)) { Remove-Item -LiteralPath $staging -Recurse -Force }
  if ($deliveryStaging -and (Test-Path -LiteralPath $deliveryStaging)) { Remove-Item -LiteralPath $deliveryStaging -Recurse -Force }
}
