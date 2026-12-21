# The fixed Go image is downloaded only after confirmation.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not [Environment]::Is64BitOperatingSystem) { throw 'Нужна 64-битная Windows.' }
if ([Environment]::OSVersion.Version.Major -lt 10) { throw 'Нужна Windows 10 или новее.' }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  throw 'Установите Node.js 22.13 или новее из официального источника, затем запустите установку снова.'
}
& node.exe -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<22||(a===22&&b<13))process.exit(1)"
if ($LASTEXITCODE -ne 0) { throw 'Нужен Node.js версии 22.13 или новее.' }
Write-Host 'Установка зависимостей из package-lock.json без lifecycle-скриптов...'
& npm.cmd ci --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm ci завершился ошибкой.' }
Write-Host 'Сборка интерфейса...'
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Сборка интерфейса не выполнена.' }
Write-Host 'Проверка локального запуска во временном каталоге (без Docker)...'
& node.exe scripts/check-installation.js --full
if ($LASTEXITCODE -ne 0) { throw 'Локальная проверка не прошла. Данные пользователя не изменены.' }

if (-not (Get-Command docker.exe -ErrorAction SilentlyContinue)) {
  Write-Warning 'Docker CLI не найден. Курс и SQL Playground доступны; Go Runner будет недоступен.'
} else {
  $endpoint = $null
  if ($env:DOCKER_HOST -and $env:DOCKER_CONTEXT) {
    Write-Warning 'Одновременно заданы DOCKER_HOST и DOCKER_CONTEXT. Выберите одно локальное подключение.'
  } elseif ($env:DOCKER_HOST) {
    $endpoint = $env:DOCKER_HOST
  } else {
    $endpoint = (& docker.exe context inspect --format '{{(index .Endpoints "docker").Host}}' 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { $endpoint = $null }
  }
  if (-not $endpoint -or ($endpoint -notmatch '^unix:///[^\s?#]+$' -and $endpoint -notmatch '^npipe:////\./pipe/[a-zA-Z0-9_.-]+$')) {
    Write-Warning 'Не найден локальный Docker endpoint. Загрузка образа пропущена.'
  } else {
    # Pin every command to the validated endpoint, independent of later context changes.
    $oldHost = $env:DOCKER_HOST; $oldContext = $env:DOCKER_CONTEXT
    $oldTls = $env:DOCKER_TLS; $oldTlsVerify = $env:DOCKER_TLS_VERIFY; $oldCert = $env:DOCKER_CERT_PATH
    try {
      $env:DOCKER_HOST = $null; $env:DOCKER_CONTEXT = $null; $env:DOCKER_TLS = $null; $env:DOCKER_TLS_VERIFY = $null; $env:DOCKER_CERT_PATH = $null
      & docker.exe --host $endpoint info --format '{{.ServerVersion}}' 2>$null | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning 'Docker daemon недоступен. Запустите Docker Desktop перед использованием Go Runner.' }
      else {
        & docker.exe --host $endpoint image inspect golang:1.26 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
          $download = Read-Host 'Образ golang:1.26 отсутствует. Скачать официальный образ из Docker Hub? [y/N]'
          if ($download -match '^[yYдД]$') {
            Write-Host 'Загрузка образа. Подпись издателя не проверяется автоматически.'
            & docker.exe --host $endpoint pull golang:1.26
            if ($LASTEXITCODE -ne 0) { Write-Warning 'Загрузка не удалась. Её можно повторить в приложении.' }
          }
        } else { Write-Host 'Docker и локальный образ обнаружены; реальная проверка Runner ещё необходима.' }
      }
    } finally {
      $env:DOCKER_HOST = $oldHost; $env:DOCKER_CONTEXT = $oldContext; $env:DOCKER_TLS = $oldTls; $env:DOCKER_TLS_VERIFY = $oldTlsVerify; $env:DOCKER_CERT_PATH = $oldCert
    }
  }
}
$answer = Read-Host 'Создать ярлык на рабочем столе? [y/N]'
if ($answer -match '^[yYдД]$') {
  $Desktop = [Environment]::GetFolderPath('Desktop')
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut((Join-Path $Desktop 'Go Backend Academy.lnk'))
  $shortcut.TargetPath = Join-Path $Root 'Start-Academy.cmd'
  $shortcut.WorkingDirectory = $Root
  $shortcut.Description = 'Локальное приложение Go Backend Academy'
  $shortcut.Save()
}
Write-Host 'Готово. Запустите Start-Academy.cmd. Прогресс, данные и журналы хранятся в папке data рядом с программой.'
