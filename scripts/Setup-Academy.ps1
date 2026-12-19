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
Write-Host 'Установка зависимостей из package-lock.json...'
& npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci завершился ошибкой.' }
Write-Host 'Сборка интерфейса...'
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Сборка интерфейса не выполнена.' }

if (-not (Get-Command docker.exe -ErrorAction SilentlyContinue)) {
  Write-Warning 'Docker CLI не найден. Курс и SQL Playground доступны; Go Runner будет недоступен.'
} else {
  & docker.exe info --format '{{.ServerVersion}}' 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Warning 'Docker daemon недоступен. Запустите Docker Desktop перед использованием Go Runner.' }
  else {
    & docker.exe image inspect golang:1.26 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
      $download = Read-Host 'Образ golang:1.26 отсутствует. Скачать официальный образ из Docker Hub? [y/N]'
      if ($download -match '^[yYдД]$') {
        if ($env:DOCKER_HOST -and $env:DOCKER_HOST -notmatch '^(unix|npipe)://') { throw 'Сетевой DOCKER_HOST запрещён.' }
        $endpoint = & docker.exe context inspect --format '{{.Endpoints.docker.Host}}'
        if ($LASTEXITCODE -ne 0 -or $endpoint -notmatch '^(unix|npipe)://') { throw 'Требуется локальный Docker context (unix/npipe).' }
        Write-Host 'Загрузка образа. Подпись издателя не проверяется автоматически.'
        & docker.exe pull golang:1.26
        if ($LASTEXITCODE -ne 0) { Write-Warning 'Загрузка не удалась. Её можно повторить в приложении.' }
      }
    }
    else { Write-Host 'Docker и локальный образ обнаружены; реальная проверка Runner ещё необходима.' }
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
Write-Host 'Готово. Запустите Start-Academy.cmd. Прогресс хранится отдельно в LOCALAPPDATA.'
