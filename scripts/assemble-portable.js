// Release assembly. Windows CLI uses the current x64 Node runtime and creates only a new directory.
import {copyFileSync,cpSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,statSync,unlinkSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {basename,dirname,join,relative,resolve,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {defaultDataDirectory} from '../server/instance-identity.js';
import {packPortableArchive} from '../server/portable-archive.js';

const SOURCE=fileURLToPath(new URL('../',import.meta.url));
const contained=(parent,child)=>{const rel=relative(parent,child);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+(process.platform==='win32'?'\\':'/')))};
// Resolve existing ancestors too: a not-yet-created data directory may sit below a junction.
function canonicalFuturePath(path){
 let current=resolve(path),suffix=[];
 for(;;){
  try{lstatSync(current);return join(realpathSync(current),...suffix)}catch(e){
   if(e.code!=='ENOENT')throw e;
   // A dangling link is not a missing directory that is safe to ignore.
   try{if(lstatSync(current).isSymbolicLink())throw Error(`Недоступная ссылка в пути данных: ${current}`)}catch(inner){if(inner.code!=='ENOENT')throw inner}
   const parent=dirname(current);if(parent===current)throw Error('Не удалось определить путь данных.');suffix.unshift(basename(current));current=parent;
  }
 }
}
function checkNoLinks(path){const s=lstatSync(path);if(s.isSymbolicLink())throw Error(`Символьная ссылка в исходных файлах: ${path}`);if(s.isDirectory())for(const name of readdirSync(path))checkNoLinks(join(path,name));else if(!s.isFile())throw Error(`Неподдерживаемый исходный файл: ${path}`)}
async function sha256(path){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex')}
export async function fetchNodeLicense(version){
 if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Некорректная версия Node.js.');
 const response=await fetch(`https://api.github.com/repos/nodejs/node/contents/LICENSE?ref=v${version}`,{headers:{'User-Agent':'Go-Backend-Academy-build','Accept':'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error(`Не удалось получить лицензию Node.js ${version}: HTTP ${response.status}.`);
 let bytes=0;const chunks=[];for await(const chunk of response.body){bytes+=chunk.length;if(bytes>600000)throw Error('Ответ с лицензией слишком велик.');chunks.push(Buffer.from(chunk))}
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(data.path!=='LICENSE'||data.encoding!=='base64'||typeof data.content!=='string')throw Error('Не удалось проверить формат лицензии Node.js.');
 const result=Buffer.from(data.content.replace(/\s/g,''),'base64');if(result.length<1000||result.length>400000||!result.toString('utf8').includes('Node.js'))throw Error('Некорректная лицензия Node.js.');return result;
}
function runNpm(args,cwd){
 const windows=process.platform==='win32';const cmd=windows?(process.env.ComSpec||'cmd.exe'):'npm';const commandArgs=windows?['/d','/s','/c','npm.cmd',...args]:args;
 const r=spawnSync(cmd,commandArgs,{cwd,stdio:'inherit',windowsHide:true,timeout:600000});if(r.error||r.status!==0)throw Error('Команда npm не завершена: '+args.join(' '));
}
export function installProduction(stage){runNpm(['ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],stage)}
export function verifyStage(stage,runtime){
 const result=spawnSync(runtime,['scripts/check-installation.js','--full'],{cwd:stage,stdio:'inherit',windowsHide:true,timeout:60000});if(result.error||result.status!==0)throw Error('Проверка собранного каталога не пройдена.');
}
export function buildSource(source){
 runNpm(['run','validate:content'],source);runNpm(['run','build'],source);
}
export function installSourceDependencies(source){
 runNpm(['ci','--ignore-scripts','--no-audit','--no-fund'],source);
}
// Injectable operations allow failure and file-boundary tests without creating a release.
export async function assemblePortable({output,source=SOURCE,runtime=process.execPath,version=process.versions.node,license,install=installProduction,verify=verifyStage,dataRoot}={}){
 if(typeof output!=='string'||!output.trim())throw Error('Укажите новый выходной каталог.');
 const root=realpathSync(source),out=resolve(output),parent=realpathSync(dirname(out)),actual=join(parent,basename(out));
 if(contained(root,actual))throw Error('Выходной каталог должен находиться вне исходного репозитория.');
 const userData=dataRoot||defaultDataDirectory();
 if(contained(canonicalFuturePath(userData),actual))throw Error('Выходной каталог не должен находиться в папке данных пользователя.');
 if(existsSync(actual))throw Error('Выходной каталог уже существует; перезапись запрещена.');
 const node=realpathSync(runtime);if(!statSync(node).isFile())throw Error('Исполняемый файл Node.js недоступен.');
 if(!Buffer.isBuffer(license)||license.length<1000||license.length>400000)throw Error('Нужна лицензия Node.js для используемой версии.');
 // The published program folder carries only what the service needs to run:
 // server code and content, the built UI, production dependencies, the
 // bundled Node.js runtime and the start launcher. Everything needed to
 // install, check or update it (installer scripts, maintenance checks and
 // operator docs) goes to the sibling installer/ folder instead.
 const runtimeFiles=['server','shared','content','dist','package.json','Start-Academy.cmd'];
 const installerDocs=['START.md','UPDATE.md'];
 const installerScripts=['Install-Academy.ps1','docker-prepare.ps1','check-installation.js','verify-server-process.js','update-portable.js'];
 for(const item of [...runtimeFiles,...installerDocs,'package-lock.json','Update-Academy.cmd'])checkNoLinks(join(root,item));checkNoLinks(join(root,'src','designMath.js'));for(const item of ['Start-Academy.ps1','docker-prepare.ps1','check-installation.js','verify-server-process.js','update-portable.js','Install-Academy.ps1','Check-Portable.cmd'])checkNoLinks(join(root,'scripts',item));
 mkdirSync(actual);const marker=join(actual,'BUILD_INCOMPLETE.txt');writeFileSync(marker,'Сборка не завершена. Не запускайте файлы этого каталога.\n');const stage=join(actual,'.working');mkdirSync(stage);const installerStage=join(actual,'.working-installer');mkdirSync(installerStage);
 for(const item of runtimeFiles)cpSync(join(root,item),join(stage,item),{recursive:true,errorOnExist:true,force:false});
 mkdirSync(join(stage,'src'));copyFileSync(join(root,'src','designMath.js'),join(stage,'src','designMath.js'));
 mkdirSync(join(stage,'scripts'));for(const item of ['Start-Academy.ps1','docker-prepare.ps1'])copyFileSync(join(root,'scripts',item),join(stage,'scripts',item));
 // Temporary assembly-only aids: the lockfile lets npm ci resolve the exact
 // production tree, and the check scripts run the stage verification. Both
 // are removed again before publishing, so the installed program stays
 // runtime-only.
 copyFileSync(join(root,'package-lock.json'),join(stage,'package-lock.json'));
 for(const item of ['check-installation.js','verify-server-process.js'])copyFileSync(join(root,'scripts',item),join(stage,'scripts',item));
 for(const item of installerScripts)copyFileSync(join(root,'scripts',item),join(installerStage,item));
 for(const item of installerDocs)copyFileSync(join(root,item),join(installerStage,item));
 copyFileSync(join(root,'Update-Academy.cmd'),join(installerStage,'Update-Academy.cmd'));
 copyFileSync(join(root,'scripts','Check-Portable.cmd'),join(installerStage,'Check-Portable.cmd'));
 writeFileSync(join(installerStage,'Install-Academy.cmd'),'@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Academy.ps1" %*\r\nif errorlevel 1 pause\r\n');
 mkdirSync(join(stage,'runtime'));const bundled=join(stage,'runtime','node.exe');copyFileSync(node,bundled);mkdirSync(join(stage,'licenses','nodejs'),{recursive:true});writeFileSync(join(stage,'licenses','nodejs','LICENSE'),license);
 writeFileSync(join(stage,'portable.json'),JSON.stringify({format:'go-backend-academy-portable',version:1,nodeVersion:version,nodeSha256:await sha256(bundled)},null,2)+'\n');
 await install(stage);if(!existsSync(join(stage,'node_modules')))throw Error('Production-зависимости отсутствуют.');
 rmSync(join(stage,'package-lock.json'),{force:true});
 await verify(stage,bundled);
 for(const item of ['check-installation.js','verify-server-process.js'])rmSync(join(stage,'scripts',item),{force:true});
 const finished=join(actual,'GoBackendAcademy');renameSync(stage,finished);renameSync(installerStage,join(actual,'installer'));unlinkSync(marker);return finished;
}
async function main(){
 if(process.platform!=='win32'||process.arch!=='x64')throw Error('Сборка переносимой версии поддерживается только на Windows x64 с Node.js x64.');
 const [major,minor]=process.versions.node.split('.').map(Number);if(major<22||(major===22&&minor<13))throw Error('Для сборки нужен Node.js 22.13 или новее.');
 const args=process.argv.slice(2);const wantsArchive=args.includes('--archive');
 if(args.length!==2&&!(wantsArchive&&args.length===3&&args[2]==='--archive')||args[0]!=='--out'||!args[1]||args[1].startsWith('--'))throw Error('Использование: node scripts/assemble-portable.js --out <новый-каталог-вне-проекта> [--archive]');
 if(existsSync(resolve(args[1])))throw Error('Выходной каталог уже существует; перезапись запрещена.');
 buildSource(SOURCE);
 const license=await fetchNodeLicense(process.versions.node);const dir=await assemblePortable({output:args[1],license});
 console.log(`Каталог сборки: ${dir}`);
 if(wantsArchive){
  const archivePath=join(dirname(dir),'GoBackendAcademy-Setup.zip');
  const packed=await packPortableArchive({programDir:dir,installerDir:join(dirname(dir),'installer'),archivePath});
  console.log(`Скачиваемый установщик: ${packed.archivePath} (${packed.files} файлов; внутри — корневой Start-Academy.cmd, папка installer с установкой/проверкой/обновлением и папка program только с файлами работы сервиса). Выложите этот файл в GitHub Release. После распаковки на целевом компьютере Start-Academy.cmd установит папку program в соседнюю папку GoBackendAcademy и запустит её. Docker и Windows-сценарии требуют отдельной проверки.`);
 }else console.log('Запуск: Start-Academy.cmd в подпапке GoBackendAcademy (установка из каталога сборки: installer\\Install-Academy.cmd). Docker и Windows-сценарии требуют отдельной проверки.');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e.message);process.exitCode=1});
