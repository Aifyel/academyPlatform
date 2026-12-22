// Safe in-place update of a portable Academy installation: full copy of the previous
// program, journalled rename swap, verification of the new directory, automatic
// rollback when verification fails, and an explicit rollback operation afterwards.
// The user's data directory is never read or written by this module. It cannot prove
// that the old program is stopped; the caller must confirm that separately.
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {accessSync, constants, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, relative, resolve} from 'node:path';
import {defaultDataDirectory} from './instance-identity.js';

const FORMAT='go-backend-academy-portable';
const TERMINAL_PHASES=new Set(['completed','rolled-back','rollback-completed','failed']);
const contained=(parent,child)=>{const rel=relative(parent,child);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+(process.platform==='win32'?'\\':'/')))};
function canonicalFuturePath(path){
 let current=resolve(path),suffix=[];
 for(;;){
  try{lstatSync(current);return join(realpathSync(current),...suffix)}catch(e){
   if(e.code!=='ENOENT')throw e;
   try{if(lstatSync(current).isSymbolicLink())throw Error(`Недоступная ссылка в пути данных: ${current}`)}catch(inner){if(inner.code!=='ENOENT')throw inner}
   const parent=dirname(current);if(parent===current)throw Error('Не удалось определить путь данных.');suffix.unshift(basename(current));current=parent;
  }
 }
}
function parseVersion(text,label){
 const m=/^(\d+)\.(\d+)\.(\d+)$/.exec(String(text||''));
 if(!m)throw Error(`${label}: некорректная версия приложения.`);
 return m.slice(1).map(Number);
}
function compareVersion(a,b){for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i]?1:-1}return 0}
function sha256File(path){return createHash('sha256').update(readFileSync(path)).digest('hex')}
function readJson(path,label){
 try{return JSON.parse(readFileSync(path,'utf8'))}catch{throw Error(`${label}: повреждён или недоступен.`)}
}
// Validates one assembled program directory without executing anything from it.
function inspectProgram(dir,label){
 if(typeof dir!=='string'||!dir.trim())throw Error(`${label}: укажите каталог программы.`);
 let root;
 try{root=realpathSync(dir)}catch{throw Error(`${label}: каталог не существует.`)}
 if(!statSync(root).isDirectory())throw Error(`${label}: это не каталог.`);
 if(existsSync(join(root,'BUILD_INCOMPLETE.txt')))throw Error(`${label}: сборка не завершена (BUILD_INCOMPLETE.txt); запуск запрещён.`);
 const portable=readJson(join(root,'portable.json'),label);
 if(portable.format!==FORMAT||!Number.isSafeInteger(portable.version)||portable.version<1||!/^[a-f0-9]{64}$/.test(portable.nodeSha256||''))throw Error(`${label}: portable.json не соответствует переносимой сборке.`);
 const runtime=join(root,'runtime','node.exe');
 if(!existsSync(runtime)||!statSync(runtime).isFile()||lstatSync(runtime).isSymbolicLink())throw Error(`${label}: встроенный Node.js отсутствует или повреждён.`);
 if(sha256File(runtime)!==portable.nodeSha256)throw Error(`${label}: встроенный Node.js не совпадает с portable.json.`);
 const pkg=readJson(join(root,'package.json'),label);
 const version=parseVersion(pkg.version,label);
 return {root,version,versionText:pkg.version,portable};
}
function assertOutsideData(root,label){
 if(contained(canonicalFuturePath(defaultDataDirectory()),root))throw Error(`${label}: каталог находится в папке данных пользователя.`);
}
function defaultCopy(src,dst){cpSync(src,dst,{recursive:true,errorOnExist:true,force:false,dereference:false})}
function defaultRemove(path){rmSync(path,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
export function verifyPortableProgram(dir,{checkScript}={}){
 const runtime=join(dir,'runtime','node.exe');
 // The installed program intentionally carries no maintenance scripts: the
 // caller (normally the delivery's installer folder) supplies the check
 // script, or a legacy installed layout provides its own copy.
 const script=checkScript||join(dir,'scripts','check-installation.js');
 const r=spawnSync(runtime,[script,'--full','--root',dir],{cwd:dir,stdio:'inherit',windowsHide:true,timeout:240000});
 if(r.error||r.status!==0)throw Error('Проверка новой версии не пройдена.');
}
function journalPath(backupDir){return join(backupDir,'journal.json')}
function writeJournal(backupDir,data){
 const tmp=join(backupDir,'journal.json.tmp');
 writeFileSync(tmp,JSON.stringify(data,null,2)+'\n');
 renameSync(tmp,journalPath(backupDir));
}
export function inspectPortableUpdates({backupRoot}={}){
 if(typeof backupRoot!=='string'||!backupRoot.trim())throw Error('Укажите каталог резервных копий программы.');
 const root=resolve(backupRoot);
 if(!existsSync(root))return [];
 if(!statSync(root).isDirectory())throw Error('Каталог резервных копий программы недоступен.');
 const result=[];
 for(const name of readdirSync(root).sort()){
  const dir=join(root,name);
  if(!statSync(dir).isDirectory())continue;
  const file=journalPath(dir);
  if(!existsSync(file)){result.push({operationId:name,phase:'corrupt',error:'Отсутствует journal.json.'});continue}
  try{
   const data=JSON.parse(readFileSync(file,'utf8'));
   if(typeof data!=='object'||data===null||typeof data.operationId!=='string'||typeof data.phase!=='string')throw Error('bad');
   result.push(data);
  }catch{result.push({operationId:name,phase:'corrupt',error:'Повреждён journal.json.'})}
 }
 return result;
}
function assertNoActiveOperation(backupRoot){
 for(const op of inspectPortableUpdates({backupRoot})){
  if(op.phase==='corrupt')throw Error(`Обнаружена повреждённая запись операции ${op.operationId}. Обновление заблокировано до ручной проверки каталога резервных копий.`);
  if(!TERMINAL_PHASES.has(op.phase))throw Error(`Операция ${op.operationId} не завершена (фаза ${op.phase}). Дождитесь её завершения или выполните откат этой операции.`);
 }
}
function assertWritableDirectory(dir){
 try{accessSync(dir,constants.W_OK)}catch{throw Error(`Родительский каталог программы недоступен для записи: ${dir}`)}
}
// Moves `next` into place where `current` was; returns the displaced directory path.
// On any failure the previous directory is restored before throwing.
function swapInPlace(current,next,operationId,{rename=renameSync}={}){
 const parent=dirname(current);
 const displaced=join(parent,`.academy-prev-${operationId}`);
 rename(current,displaced);
 try{rename(next,current)}catch(e){
  try{rename(displaced,current)}catch{throw Error('Не удалось установить новую версию, и восстановить предыдущую автоматически не удалось. Проверьте каталоги рядом с программой вручную; резервная копия сохранена.')}
  throw Error(`Не удалось установить новую версию: ${e.message} Предыдущая версия восстановлена.`);
 }
 return displaced;
}
function resolveBackupRoot(backupRoot,installRoot){
 return backupRoot?resolve(backupRoot):join(dirname(installRoot),'GoBackendAcademy-updates');
}
function checkLayout(install,newDir,backupRoot){
 if(contained(install.root,newDir.root)||contained(newDir.root,install.root))throw Error('Каталоги текущей и новой программы не должны находиться один внутри другого.');
 if(contained(install.root,backupRoot)||contained(backupRoot,install.root)||contained(newDir.root,backupRoot)||contained(backupRoot,newDir.root))throw Error('Каталог резервных копий не должен находиться внутри каталога программы или содержать его.');
 assertOutsideData(install.root,'Текущая программа');
 assertOutsideData(newDir.root,'Новая программа');
 assertOutsideData(backupRoot,'Резервные копии');
 if(existsSync(backupRoot)&&!statSync(backupRoot).isDirectory())throw Error('Каталог резервных копий программы недоступен.');
 assertWritableDirectory(dirname(install.root));
}

export async function applyPortableUpdate({
 installDir,newDir,backupRoot,confirmed=false,
 copy=defaultCopy,remove=defaultRemove,verify,checkScript,rename=renameSync,now=()=>new Date().toISOString(),id=()=>`op-${randomUUID()}`
}={}){
 const verifyProgram=target=>verify?verify(target):verifyPortableProgram(target,{checkScript});
 if(confirmed!==true)throw Error('Подтвердите, что программа остановлена и все вкладки закрыты. Подтверждение не доказывает остановку: проверьте также отсутствие других процессов и внешних клиентов.');
 const current=inspectProgram(installDir,'Текущая программа');
 const incoming=inspectProgram(newDir,'Новая программа');
 if(compareVersion(incoming.version,current.version)<=0)throw Error(`Версия нового каталога (${incoming.versionText}) не новее текущей (${current.versionText}). Для возврата к предыдущей версии используйте откат.`);
 const backups=resolveBackupRoot(backupRoot,current.root);
 checkLayout(current,incoming,backups);
 assertNoActiveOperation(backups);
 mkdirSync(backups,{recursive:true});
 const operationId=id(),operationDir=join(backups,operationId);
 if(existsSync(operationDir))throw Error('Идентификатор операции уже существует; повторите запуск.');
 mkdirSync(operationDir);
 const previousCopy=join(operationDir,'previous-program');
 const journal={version:1,operationId,phase:'prepared',created:now(),updated:now(),installDir:current.root,newDir:incoming.root,fromVersion:current.versionText,toVersion:incoming.versionText,backupDir:previousCopy};
 const save=phase=>{journal.phase=phase;journal.updated=now();writeJournal(operationDir,journal)};
 save('prepared');
 try{copy(current.root,previousCopy)}catch(e){
  try{remove(previousCopy)}catch{}
  journal.error=String(e.message||e).slice(0,1000);save('failed');
  throw Error(`Не удалось сохранить резервную копию текущей программы: ${journal.error} Текущая программа не изменена. Резервная копия не завершена и удалена.`);
 }
 save('installing');
 const next=join(dirname(current.root),`.academy-next-${operationId}`);
 let displaced=null;
 try{copy(incoming.root,next)}catch(e){
  try{remove(next)}catch{}
  journal.error=String(e.message||e).slice(0,1000);save('failed');
  throw Error(`Не удалось подготовить новую версию: ${journal.error} Текущая программа не изменена.`);
 }
 try{displaced=swapInPlace(current.root,next,operationId,{rename})}catch(e){
  try{remove(next)}catch{}
  journal.error=e.message;save('failed');throw e;
 }
 save('verifying');
 try{await verifyProgram(current.root)}catch(e){
  save('rolling-back');
  try{
   remove(current.root);
   rename(displaced,current.root);
  }catch(rollbackError){
   journal.error=`Проверка новой версии не пройдена: ${String(e.message||e).slice(0,500)} Автоматический откат не удался: ${String(rollbackError.message||rollbackError).slice(0,500)}`;
   save('rollback-failed');
   throw Error('Проверка новой версии не пройдена, и автоматический откат не удался. Не запускайте программу. Каталоги рядом с программой и резервная копия в журнале сохранены для ручного восстановления.');
  }
  journal.error=String(e.message||e).slice(0,1000);save('rolled-back');
  throw Error('Проверка новой версии не пройдена; предыдущая версия восстановлена автоматически. Подробности сохранены в журнале операции.');
 }
 remove(displaced);
 save('completed');
 return {operationId,phase:'completed',fromVersion:current.versionText,toVersion:incoming.versionText,backupDir:previousCopy,journalPath:journalPath(operationDir)};
}

export async function rollbackPortableUpdate({
 installDir,backupRoot,operationId,confirmed=false,
 copy=defaultCopy,remove=defaultRemove,verify,checkScript,rename=renameSync,now=()=>new Date().toISOString()
}={}){
 const verifyProgram=target=>verify?verify(target):verifyPortableProgram(target,{checkScript});
 if(confirmed!==true)throw Error('Подтвердите, что программа остановлена и все вкладки закрыты.');
 if(typeof operationId!=='string'||!operationId.trim())throw Error('Укажите идентификатор операции обновления для отката.');
 const current=inspectProgram(installDir,'Текущая программа');
 const backups=resolveBackupRoot(backupRoot,current.root);
 const operations=inspectPortableUpdates({backupRoot:backups});
 for(const op of operations){
  if(op.phase==='corrupt')throw Error(`Обнаружена повреждённая запись операции ${op.operationId}. Откат заблокирован до ручной проверки каталога резервных копий.`);
  if(op.operationId!==operationId&&!TERMINAL_PHASES.has(op.phase))throw Error(`Операция ${op.operationId} не завершена (фаза ${op.phase}). Сначала завершите или откатите её.`);
 }
 const target=operations.find(op=>op.operationId===operationId);
 if(!target)throw Error('Операция обновления не найдена в каталоге резервных копий.');
 if(target.phase!=='completed')throw Error(`Операцию сейчас нельзя откатить (фаза ${target.phase}).`);
 const operationDir=join(backups,operationId),previousCopy=join(operationDir,'previous-program');
 const previous=inspectProgram(previousCopy,'Резервная копия программы');
 if(compareVersion(previous.version,current.version)>=0)throw Error('Резервная копия не старше текущей программы; откат не требуется или журнал не соответствует этой установке.');
 if(resolve(target.installDir)!==current.root)throw Error('Журнал операции относится к другой установке программы.');
 // The previous-program copy lives inside the backups directory by construction;
 // only the current installation is checked against the backups layout and data dir.
 if(contained(backups,current.root))throw Error('Текущая программа не должна находиться внутри каталога резервных копий.');
 assertOutsideData(current.root,'Текущая программа');
 assertOutsideData(backups,'Резервные копии');
 assertWritableDirectory(dirname(current.root));
 const journal={...target,updated:now()};
 const save=phase=>{journal.phase=phase;journal.updated=now();writeJournal(operationDir,journal)};
 save('rolling-back');
 const next=join(dirname(current.root),`.academy-next-${operationId}-rollback`);
 try{copy(previousCopy,next)}catch(e){save('completed');throw Error(`Не удалось подготовить предыдущую версию: ${e.message} Текущая программа не изменена.`)}
 let displaced;
 try{displaced=swapInPlace(current.root,next,`${operationId}-rollback`,{rename})}catch(e){save('completed');throw e}
 try{await verifyProgram(current.root)}catch(e){
  try{remove(current.root);rename(displaced,current.root);save('completed')}catch{save('rollback-verification-failed');throw Error('Проверка предыдущей версии не пройдена, и восстановить текущую автоматически не удалось. Не запускайте программу; проверьте каталоги вручную.')}
  throw Error('Проверка предыдущей версии не пройдена; текущая версия восстановлена. Операция не помечена откатом.');
 }
 remove(displaced);
 save('rollback-completed');
 return {operationId,phase:'rollback-completed',fromVersion:current.versionText,toVersion:previous.versionText,backupDir:previousCopy,journalPath:journalPath(operationDir)};
}
