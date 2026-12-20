import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,lstatSync,realpathSync,readFileSync,openSync,writeFileSync,fsyncSync,closeSync,unlinkSync,constants} from 'node:fs';
import {join} from 'node:path';

// Journal contains only a validated endpoint and generated container name, never code.
export function createRunnerJournal(directory,{kind='go'}={}){
 if(!['go','postgres'].includes(kind))throw Error('Некорректный тип журнала');
 mkdirSync(directory,{recursive:true,mode:0o700});
 if(!lstatSync(directory).isDirectory())throw Error('Некорректный каталог Runner');
 const root=realpathSync(directory),work=join(root,'work'),journal=join(root,'pending.json'),lockfile=join(root,'lock.sqlite');
 mkdirSync(work,{mode:0o700,recursive:true});
 function checkWork(){if(!lstatSync(work).isDirectory()||realpathSync(work)!==work)throw Error('Недопустимый каталог Runner')}
 checkWork();
 try{if(!lstatSync(lockfile).isFile())throw Error('Некорректная блокировка Runner')}catch(e){if(e.code!=='ENOENT')throw e}
 const lock=new DatabaseSync(lockfile);lock.exec('PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS runner_lock (id INTEGER PRIMARY KEY)');
 let held=false,closed=false;
 const localEndpoint=value=>typeof value==='string'&&value.length<=1024&&(/^(?:unix:\/\/\/)[^\s?#]+$/i.test(value)||/^npipe:\/\/\/\/\.\/pipe\/[a-z0-9_.-]+$/i.test(value));
 const validName=value=>typeof value==='string'&&(kind==='go'?/^academy-(?:project-)?[0-9a-f]{24}$/:/^academy-pg-[0-9a-f]{24}$/).test(value);
 function read(){
  let info;try{info=lstatSync(journal)}catch(e){if(e.code==='ENOENT')return null;throw e}
  if(!info.isFile()||info.size>4096)throw Error('Повреждён журнал Runner');
  const fd=openSync(journal,constants.O_RDONLY|(constants.O_NOFOLLOW||0));let data;try{data=JSON.parse(readFileSync(fd,'utf8'))}finally{closeSync(fd)}
  if(!data||Array.isArray(data)||Object.keys(data).sort().join(',')!=='endpoint,name,version'||data.version!==1||!validName(data.name)||!localEndpoint(data.endpoint))throw Error('Повреждён журнал Runner');
  checkWork();return {endpoint:data.endpoint,name:data.name,dir:join(work,data.name),containerGone:false};
 }
 return {
  acquire(){if(closed||held)return false;try{lock.exec('BEGIN IMMEDIATE');held=true;return true}catch(e){if(e.code==='ERR_SQLITE_ERROR'&&/locked|busy/i.test(e.message))return false;throw e}},
  release(){if(held){lock.exec('ROLLBACK');held=false}},
  read,
  start(endpoint,name){if(!held||!validName(name)||!localEndpoint(endpoint))throw Error('Нельзя зарегистрировать запуск');checkWork();const fd=openSync(journal,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|(constants.O_NOFOLLOW||0),0o600);try{writeFileSync(fd,JSON.stringify({version:1,endpoint,name}));fsyncSync(fd)}finally{closeSync(fd)}return join(work,name)},
  validateWork:checkWork,
  clear(){if(!held)throw Error('Нет блокировки Runner');unlinkSync(journal)},
  close(){if(closed)return;if(held){lock.exec('ROLLBACK');held=false}lock.close();closed=true}
 };
}
