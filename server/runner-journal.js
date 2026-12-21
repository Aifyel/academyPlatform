import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdirSync,lstatSync,realpathSync,openSync,readSync,fstatSync,writeFileSync,fsyncSync,closeSync,unlinkSync,renameSync,constants} from 'node:fs';
import {join} from 'node:path';

// Journal contains only a validated endpoint, generated name and optional Docker container ID, never code or credentials.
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
  const fd=openSync(journal,constants.O_RDONLY|(constants.O_NOFOLLOW||0));let data;
  try{
   const st=fstatSync(fd);if(!st.isFile()||st.ino!==info.ino||st.dev!==info.dev||st.size!==info.size||st.size>4096)throw Error('Журнал Runner изменился');
   const buf=Buffer.alloc(st.size+1);let n=0;while(n<buf.length){const got=readSync(fd,buf,n,buf.length-n,n);if(!got)break;n+=got}
   if(n!==st.size||fstatSync(fd).size!==st.size)throw Error('Журнал Runner изменился');
   data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)));
  }finally{closeSync(fd)}
  if(!data||typeof data!=='object'||Array.isArray(data)||!validName(data.name)||!localEndpoint(data.endpoint))throw Error('Повреждён журнал Runner');
  const fields=Object.keys(data).sort().join(',');
  const v1=data.version===1&&fields==='endpoint,name,version';
  const v2=data.version===2&&fields==='containerId,endpoint,name,version'&&typeof data.containerId==='string'&&/^[a-f0-9]{64}$/.test(data.containerId);
  if(!v1&&!v2)throw Error('Повреждён журнал Runner');
  checkWork();return {endpoint:data.endpoint,name:data.name,dir:join(work,data.name),containerGone:false,...(v2?{containerId:data.containerId}:{})};
 }
 function assertCurrent(expected){
  if(!held)throw Error('Нет блокировки Runner');
  const actual=read();
  if(!actual||!expected||actual.endpoint!==expected.endpoint||actual.name!==expected.name||actual.containerId!==expected.containerId)throw Error('Журнал Runner изменился');
 }
 return {
  assertCurrent,
  acquire(){if(closed||held)return false;try{lock.exec('BEGIN IMMEDIATE');held=true;return true}catch(e){if(e.code==='ERR_SQLITE_ERROR'&&/locked|busy/i.test(e.message))return false;throw e}},
  release(){if(held){lock.exec('ROLLBACK');held=false}},
  read,
  start(endpoint,name){if(!held||!validName(name)||!localEndpoint(endpoint))throw Error('Нельзя зарегистрировать запуск');checkWork();const fd=openSync(journal,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|(constants.O_NOFOLLOW||0),0o600);try{writeFileSync(fd,JSON.stringify({version:1,endpoint,name}));fsyncSync(fd)}finally{closeSync(fd)}return join(work,name)},
  bindContainer(endpoint,name,containerId){
   if(!held||!localEndpoint(endpoint)||!validName(name)||typeof containerId!=='string'||!/^[a-f0-9]{64}$/.test(containerId))throw Error('Нельзя сохранить ID контейнера');
   const current=read();if(!current||current.endpoint!==endpoint||current.name!==name||(current.containerId&&current.containerId!==containerId))throw Error('Журнал контейнера изменился');
   if(current.containerId===containerId)return;
   const tmp=join(root,'.pending-'+randomUUID()+'.part');let fd;
   try{
    fd=openSync(tmp,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|(constants.O_NOFOLLOW||0),0o600);
    writeFileSync(fd,JSON.stringify({version:2,endpoint,name,containerId}));fsyncSync(fd);closeSync(fd);fd=undefined;
    // A process crash leaves either the old intent or the replacement. Directory
    // durability across power loss is not guaranteed by this operation.
    renameSync(tmp,journal);
   }finally{if(fd!==undefined)try{closeSync(fd)}catch{}try{unlinkSync(tmp)}catch{}}
   const saved=read();if(!saved||saved.endpoint!==endpoint||saved.name!==name||saved.containerId!==containerId)throw Error('Запись ID контейнера не подтверждена');
  },
  validateWork:checkWork,
  clear(expected){if(!held)throw Error('Нет блокировки Runner');if(expected)assertCurrent(expected);unlinkSync(journal)},
  close(){if(closed)return;if(held){lock.exec('ROLLBACK');held=false}lock.close();closed=true}
 };
}
