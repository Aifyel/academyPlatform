# The backend listens exclusively on 127.0.0.1; never expose it or its Docker connection externally.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Url = 'http://127.0.0.1:3001'
function Test-Academy {
  try { $r = Invoke-RestMethod -Uri "$Url/api/health" -TimeoutSec 1; return $r.name -eq 'go-backend-academy' } catch { return $false }
}
if (Test-Academy) { Start-Process $Url; exit 0 }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { throw 'Node.js не найден. Запустите подготовку Setup-Academy.cmd.' }
if (-not (Test-Path (Join-Path $Root 'dist\index.html')) -or -not (Test-Path (Join-Path $Root 'node_modules'))) { throw 'Приложение не собрано. Сначала запустите Setup-Academy.cmd.' }
# Fail rather than open an unrelated service already listening on the port.
$probe = New-Object System.Net.Sockets.TcpClient
try { $probe.Connect('127.0.0.1', 3001); throw 'Порт 3001 занят другим приложением.' } catch [System.Net.Sockets.SocketException] { } finally { $probe.Dispose() }
$Data = Join-Path $env:LOCALAPPDATA 'GoBackendAcademy'
New-Item -ItemType Directory -Force -Path $Data | Out-Null
$node = (Get-Command node.exe).Source
$process = Start-Process -FilePath $node -ArgumentList 'server/index.js' -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Data 'server.log') -RedirectStandardError (Join-Path $Data 'server-error.log')
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 250
  if (Test-Academy) { Start-Process $Url; exit 0 }
  if ($process.HasExited) { throw "Сервер завершился. Подробности: $Data\server-error.log" }
}
throw "Сервер не отвечает. Подробности: $Data\server-error.log"
