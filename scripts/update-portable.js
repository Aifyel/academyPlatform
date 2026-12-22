// Command line for the journalled portable update. This file normally lives
// in the delivery's installer folder, next to check-installation.js, while
// the updater module itself is taken from the installed program
// (<install>/server/portable-updater.js) — the installed program folder
// carries service files only, no maintenance scripts. Confirmation only
// records the caller's statement that the program is stopped; it is not
// proof of stopping.
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const scriptDir=dirname(fileURLToPath(import.meta.url));
const USAGE='Использование:\n  node update-portable.js --install <каталог-программы> --from <новый-каталог> [--backup-root <каталог>] --confirmed-stopped\n  node update-portable.js --install <каталог-программы> --rollback <идентификатор-операции> [--backup-root <каталог>] --confirmed-stopped\n  node update-portable.js --install <каталог-программы> --backup-root <каталог> --list';
function parseArgs(argv){
 const options={};
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];
  if(arg==='--confirmed-stopped')options.confirmed=true;
  else if(arg==='--list')options.list=true;
  else if(['--install','--from','--backup-root','--rollback'].includes(arg)){
   const value=argv[++i];
   if(!value||value.startsWith('--'))throw Error(USAGE);
   options[arg.slice(2).replace('-','')]=value;
  }else throw Error(USAGE);
 }
 if(!options.install)throw Error(USAGE);
 if((options.rollback&&options.from)||(!options.rollback&&!options.from&&!options.list))throw Error(USAGE);
 if(options.list&&(options.from||options.rollback))throw Error(USAGE);
 return options;
}
async function loadUpdater(installDir){
 const modulePath=join(installDir,'server','portable-updater.js');
 if(!existsSync(modulePath))throw Error(`В установленной программе нет server/portable-updater.js (${installDir}). Восстановите установленную программу или укажите другой --install.`);
 return import(pathToFileURL(modulePath).href);
}
function verifyProgram(dir){
 const runtime=join(dir,'runtime','node.exe');
 // Go delivery: runtime/node.exe is academy.exe and self-verifies via --check.
 try{const manifest=JSON.parse(readFileSync(join(dir,'portable.json'),'utf8'));if(manifest.engine==='go'){const r=spawnSync(runtime,['--check'],{cwd:dir,stdio:'inherit',windowsHide:true,timeout:240000});if(r.error||r.status!==0)throw Error('Проверка новой версии не пройдена.');return}}catch(e){if(e.message==='Проверка новой версии не пройдена.')throw e}
 const checkScript=join(scriptDir,'check-installation.js');
 const r=spawnSync(runtime,[checkScript,'--full','--root',dir],{cwd:dir,stdio:'inherit',windowsHide:true,timeout:240000});
 if(r.error||r.status!==0)throw Error('Проверка новой версии не пройдена.');
}
async function main(){
 const options=parseArgs(process.argv.slice(2));
 const installDir=resolve(options.install);
 const backupRoot=options.backuproot?resolve(options.backuproot):undefined;
 const {applyPortableUpdate,rollbackPortableUpdate,inspectPortableUpdates}=await loadUpdater(installDir);
 if(options.list){
  const operations=inspectPortableUpdates({backupRoot:backupRoot||resolve(installDir,'..','GoBackendAcademy-updates')});
  console.log(JSON.stringify(operations.map(({operationId,phase,fromVersion,toVersion,created,error})=>({operationId,phase,fromVersion,toVersion,created,error})),null,2));
  return;
 }
 if(!options.confirmed)throw Error('Требуется подтверждение --confirmed-stopped: остановите программу и закройте все вкладки. Это не доказывает остановку; проверьте отсутствие других процессов и внешних клиентов самостоятельно.');
 const checkScript=join(scriptDir,'check-installation.js');
 if(options.rollback){
  const result=await rollbackPortableUpdate({installDir,backupRoot,operationId:options.rollback,confirmed:true,verify:verifyProgram,checkScript});
  console.log(`Откат выполнен: операция ${result.operationId}, версия ${result.fromVersion} → ${result.toVersion}. Резервная копия сохранена: ${result.backupDir}`);
  return;
 }
 const result=await applyPortableUpdate({installDir,newDir:resolve(options.from),backupRoot,confirmed:true,verify:verifyProgram,checkScript});
 console.log(`Обновление выполнено: операция ${result.operationId}, версия ${result.fromVersion} → ${result.toVersion}. Предыдущая версия сохранена для отката: ${result.backupDir}`);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e.message);process.exitCode=1});
