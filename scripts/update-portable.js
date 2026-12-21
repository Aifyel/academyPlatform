// Command line for the journalled portable update. Confirmation only records the
// caller's statement that the program is stopped; it is not proof of stopping.
import {applyPortableUpdate,rollbackPortableUpdate,inspectPortableUpdates} from '../server/portable-updater.js';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const USAGE='Использование:\n  node scripts/update-portable.js --install <каталог-программы> --from <новый-каталог> [--backup-root <каталог>] --confirmed-stopped\n  node scripts/update-portable.js --install <каталог-программы> --rollback <идентификатор-операции> [--backup-root <каталог>] --confirmed-stopped\n  node scripts/update-portable.js --install <каталог-программы> --backup-root <каталог> --list';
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
async function main(){
 const options=parseArgs(process.argv.slice(2));
 const installDir=resolve(options.install);
 const backupRoot=options.backuproot?resolve(options.backuproot):undefined;
 if(options.list){
  const operations=inspectPortableUpdates({backupRoot:backupRoot||resolve(installDir,'..','GoBackendAcademy-updates')});
  console.log(JSON.stringify(operations.map(({operationId,phase,fromVersion,toVersion,created,error})=>({operationId,phase,fromVersion,toVersion,created,error})),null,2));
  return;
 }
 if(!options.confirmed)throw Error('Требуется подтверждение --confirmed-stopped: остановите программу и закройте все вкладки. Это не доказывает остановку; проверьте отсутствие других процессов и внешних клиентов самостоятельно.');
 if(options.rollback){
  const result=await rollbackPortableUpdate({installDir,backupRoot,operationId:options.rollback,confirmed:true});
  console.log(`Откат выполнен: операция ${result.operationId}, версия ${result.fromVersion} → ${result.toVersion}. Резервная копия сохранена: ${result.backupDir}`);
  return;
 }
 const result=await applyPortableUpdate({installDir,newDir:resolve(options.from),backupRoot,confirmed:true});
 console.log(`Обновление выполнено: операция ${result.operationId}, версия ${result.fromVersion} → ${result.toVersion}. Предыдущая версия сохранена для отката: ${result.backupDir}`);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e.message);process.exitCode=1});
