import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const installer=read('scripts/Install-Academy.ps1');
const launcher=read('scripts/Start-Academy.ps1');
const installCmd=read('Install-Academy.cmd');
const dockerHelper=read('scripts/docker-prepare.ps1');

test('installer unpacks the setup archive or copies program files into a subfolder next to itself',()=>{
 // Скачиваемый установщик: архив с программой и средством запуска в корне.
 assert.match(installer,/GoBackendAcademy-Setup\.zip/);
 assert.match(installer,/ExtractToDirectory/);
 assert.match(installer,/portable\.json/);
 assert.match(installer,/Join-Path \$Source 'GoBackendAcademy'/);
 // Штатная подпапка рядом с установщиком разрешена: запрет «внутри источника» её не касается.
 assert.match(installer,/\$DefaultDestination/);
 assert.match(installer,/\$isDefaultDestination/);
 assert.match(installer,/Test-SameOrInside \$Source \$Destination\) -and -not \$isDefaultDestination/);
 assert.match(installer,/кроме штатной подпапки GoBackendAcademy/);
 // Папка исходников без собранного комплекта собирается прямо из её файлов.
 assert.match(installer,/\$looksLikeSource/);
 assert.match(installer,/install-from-source\.js/);
 assert.match(installer,/Для установки из папки исходников нужен Node\.js/);
 assert.match(installer,/--skip-verify/);
 // Проверка до перемещения: незавершённая сборка, манифест и хэш встроенного Node.js.
 assert.match(installer,/BUILD_INCOMPLETE\.txt/);
 assert.match(installer,/Get-FileHash/);
 assert.match(installer,/nodeSha256/);
 // Защита данных пользователя и запрет перезаписи существующей программы.
 assert.match(installer,/папке данных/);
 assert.match(installer,/уже существует и не пуст/);
 // Проверка программы перед установкой, ярлык и запуск установленного Start.
 assert.match(installer,/check-installation\.js/);
 assert.match(installer,/--full/);
 assert.match(installer,/CreateShortcut/);
 assert.match(installer,/Start-Academy\.cmd/);
 // Временный каталог установки удаляется при любом исходе.
 assert.match(installer,/\.academy-install-/);
 // Повторный запуск из уже установленной программы не копирует файлы внутрь себя.
 assert.match(installer,/уже установлена в этом каталоге/);
 // Установка готовит Docker: подключение, недостающие образы и проверочные контейнеры.
 // Поставка разделяет установку и программу: установщик берёт программу из
 // соседней папки program, проверяет её staging-версию своим check-скриптом.
 assert.match(installer,/Join-Path \$Source 'program'/);
 assert.match(installer,/SourceProgram/);
 assert.match(installer,/academy-delivery-/);
 assert.match(installer,/--root/);
 assert.match(installer,/docker-prepare\.ps1/);
 assert.match(installer,/SkipDocker/);
 assert.match(installer,/Prepare-AcademyDocker/);
 assert.match(installer,/Test-AcademyDocker/);
 assert.match(installer,/Ensure-AcademyDockerImages/);
 assert.match(installer,/Test-AcademyDockerContainers/);
});

test('shared Docker helper mirrors local endpoint rules and prepares only the PostgreSQL image',()=>{
 assert.doesNotMatch(dockerHelper,/golang:1\.26/);
 assert.match(dockerHelper,/postgres:17/);
 assert.match(dockerHelper,/context inspect/);
 assert.match(dockerHelper,/DOCKER_HOST.*DOCKER_CONTEXT|DOCKER_HOST -and \$env:DOCKER_CONTEXT/);
 assert.match(dockerHelper,/npipe:\/\//);
 assert.match(dockerHelper,/image inspect/);
 assert.match(dockerHelper,/pull \$image/);
 assert.match(dockerHelper,/run --rm --pull=never --entrypoint postgres \$image --version/);
});

test('PowerShell scripts are saved as UTF-8 with BOM for Windows PowerShell 5.1',()=>{
 // Без BOM Windows PowerShell 5.1 читает .ps1 как ANSI: кириллица в строках превращается
 // в mojibake и ломает разбор кавычек (реальная ошибка на Windows при установке).
 for(const path of ['scripts/Install-Academy.ps1','scripts/Start-Academy.ps1','scripts/docker-prepare.ps1']){
  const bytes=readFileSync(new URL('../'+path,import.meta.url));
  assert.deepEqual([...bytes.subarray(0,3)],[0xEF,0xBB,0xBF],path);
  assert.match(bytes.toString('utf8'),/\S/);
 }
});

test('single launch entry point installs first when no program is present',()=>{
 assert.match(launcher,/Install-Academy\.ps1/);
 assert.match(launcher,/-Launch/);
 assert.match(launcher,/portable\.json/);
 assert.match(launcher,/package\.json/);
 assert.match(installCmd,/scripts\\Install-Academy\.ps1/);
 assert.match(installCmd,/powershell\.exe/);
 // Запуск проверяет подключение приложения к Docker и не блокирует старт без него.
 // Распакованная поставка: программа — братская папка program рядом с installer.
 assert.match(launcher,/'program'/);
 assert.match(launcher,/'installer'/);assert.match(launcher,/'Install-Academy\.ps1'/);
 assert.match(launcher,/docker-prepare\.ps1/);
 assert.match(launcher,/Test-AcademyDocker/);
 assert.match(launcher,/Docker: доступен/);
});
