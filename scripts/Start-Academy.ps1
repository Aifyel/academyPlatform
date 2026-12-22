# The backend listens exclusively on 127.0.0.1; never expose it or its Docker connection externally.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$DeliveryParent = Split-Path -Parent $PSScriptRoot
$Url = 'http://127.0.0.1:3001'
$DockerHelper = Join-Path $PSScriptRoot 'docker-prepare.ps1'
if (Test-Path -LiteralPath $DockerHelper -PathType Leaf) { . $DockerHelper }
# Единая точка входа: в папке поставки программы ещё нет — сначала установка.
# Распакованная поставка: рядом с папкой installer лежит братская папка
# program/; корневой Start-Academy.cmd запускает установленный экземпляр,
# а установка идёт из этой папки installer/.
# Плоская (легаси) поставка и папка исходников: программа — в $Root.
if (-not (Test-Path (Join-Path $Root 'portable.json')) -and -not (Test-Path (Join-Path $Root 'package.json'))) {
  $packedProgram = Join-Path $DeliveryParent 'program'
  $siblingInstaller = Join-Path (Join-Path $DeliveryParent 'installer') 'Install-Academy.ps1'
  if ((Test-Path -LiteralPath (Join-Path $packedProgram 'portable.json') -PathType Leaf) -and (Test-Path -LiteralPath $siblingInstaller -PathType Leaf)) {
    & $siblingInstaller -Launch @args
    exit 0
  }
  $installer = Join-Path $PSScriptRoot 'Install-Academy.ps1'
  if (Test-Path -LiteralPath $installer -PathType Leaf) {
    & $installer -Launch @args
    exit 0
  }
  throw 'Файлы программы рядом не найдены. Полностью распакуйте поставку или запустите Start-Academy.cmd из корня поставки.'
}
$Portable = Test-Path (Join-Path $Root 'portable.json')
# Переносимая поставка бывает на Node.js (runtime/node.exe — настоящий Node)
# и на Go (runtime/node.exe — academy.exe одним файлом, интерфейс внутри).
$Engine = 'node'
if ($Portable) {
  try {
    $manifest = Get-Content -LiteralPath (Join-Path $Root 'portable.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.engine -eq 'go') { $Engine = 'go' }
  } catch { }
}
$BundledNode = Join-Path $Root 'runtime\node.exe'
if (-not $Portable -and (Test-Path (Join-Path $Root 'runtime'))) { throw 'Не найден манифест переносимой версии. Восстановите файлы приложения.' }
if ($Portable) {
  if (-not (Test-Path -LiteralPath $BundledNode -PathType Leaf)) {
    if ($Engine -eq 'go') { throw 'Встроенный backend отсутствует (runtime\node.exe). Восстановите файлы переносимой версии.' }
    throw 'Встроенный Node.js отсутствует. Восстановите файлы переносимой версии.'
  }
  $node = $BundledNode
} else {
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $nodeCommand) { throw 'Node.js не найден. Соберите программу из исходников по INSTALL.md или используйте установщик из архива (папка installer в поставке).' }
  $node = $nodeCommand.Source
}
if ($Engine -ne 'go' -and (-not (Test-Path (Join-Path $Root 'dist\index.html')) -or -not (Test-Path (Join-Path $Root 'node_modules')))) { throw 'Приложение не собрано. Выполните npm ci и npm run build по INSTALL.md или установите программу из архива (папка installer в поставке).' }
# Compare the running server with this directory, data path and runtime. This is not authentication.
Set-Location -LiteralPath $Root
if ($Engine -eq 'go') { $ExpectedIdentity = (& $node '--identity' | Out-String).Trim() } else { $ExpectedIdentity = (& $node (Join-Path $Root 'server\instance-identity.js') | Out-String).Trim() }
if ($LASTEXITCODE -ne 0 -or $ExpectedIdentity -notmatch '^[a-f0-9]{64}$') { throw 'Не удалось определить версию этого приложения. Запуск отменён.' }
function Test-Academy {
  try { $r = Invoke-RestMethod -Uri "$Url/api/health" -TimeoutSec 1; return ($r.name -eq 'go-backend-academy' -and $r.status -eq 'ok' -and $r.identity -ceq $ExpectedIdentity) } catch { return $false }
}
if (Test-Academy) { Start-Process $Url; exit 0 }
# Fail rather than open an unrelated service already listening on the port.
$probe = New-Object System.Net.Sockets.TcpClient
try { $probe.Connect('127.0.0.1', 3001); throw 'Порт 3001 занят другим приложением, другой версией академии или сервер ещё останавливается. Проверьте и остановите работающий сервер.' } catch [System.Net.Sockets.SocketException] { } finally { $probe.Dispose() }
# Данные и журналы — рядом с программой: у установленной версии это папка data в каталоге установщика, у исходников — data/ каталога программы.
if ($env:ACADEMY_DATA_DIR) { $Data = $env:ACADEMY_DATA_DIR }
elseif ($Portable) { $Data = Join-Path (Split-Path -Parent $Root) 'data' }
else { $Data = Join-Path $Root 'data' }
$env:ACADEMY_DATA_DIR = $Data
New-Item -ItemType Directory -Force -Path $Data | Out-Null
# Проверка подключения приложения к Docker при запуске: ограничена по времени и
# никогда не блокирует старт — без Docker доступны локальный Go, чтение и встроенная SQL-песочница.
if (Get-Command Test-AcademyDocker -ErrorAction SilentlyContinue) {
  try {
    $dockerStatus = Test-AcademyDocker
    if ($dockerStatus.Available) { Write-Host "Docker: доступен ($($dockerStatus.Endpoint))" }
    else { Write-Host "Docker: недоступен ($($dockerStatus.Reason)) PostgreSQL-функции требуют Docker Desktop; локальный Go и чтение материалов доступны без него." }
  } catch {
    Write-Host 'Docker: проверка не завершена, запуск продолжается.'
  }
}
if ($Engine -eq 'go') {
  $process = Start-Process -FilePath $node -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Data 'server.log') -RedirectStandardError (Join-Path $Data 'server-error.log')
} else {
  $process = Start-Process -FilePath $node -ArgumentList 'server/index.js' -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Data 'server.log') -RedirectStandardError (Join-Path $Data 'server-error.log')
}
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 250
  if ($process.HasExited) { throw "Сервер завершился. Подробности: $Data\server-error.log" }
  if (Test-Academy) { Start-Process $Url; exit 0 }
}
throw "Сервер не ответил вовремя и может ещё запускаться. Не изменяйте и не копируйте данные до проверки состояния процесса. Подробности: $Data\server-error.log"
