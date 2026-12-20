import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,lstat,readdir,open,link,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {isPostgresArchive,MAX_POSTGRES_ARCHIVE_BYTES} from './docker-postgres-transfer.js';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const MAX_SNAPSHOTS=20,MAX_SNAPSHOT_TOTAL_BYTES=128*1024*1024;
class SnapshotError extends Error{constructor(status,message){super(message);this.status=status}}
const error=(status,message)=>new SnapshotError(status,message);
export function createPostgresSnapshots(directory){
 let queue=Promise.resolve();
 const serial=fn=>{const next=queue.then(fn,fn);queue=next.catch(()=>{});return next};
 async function ensure(){if(!directory)throw error(503,'Локальная библиотека снимков недоступна.');await mkdir(directory,{recursive:true,mode:0o700});const dir=await lstat(directory);if(!dir.isDirectory()||dir.isSymbolicLink())throw error(503,'Каталог снимков недоступен или является ссылкой.')}
 async function withWriteLock(fn){await ensure();const lock=join(directory,'.write-lock');try{await mkdir(lock,{mode:0o700})}catch(e){if(e.code==='EEXIST')throw error(409,'Библиотека снимков занята или осталась блокировка после сбоя. См. README перед удалением блокировки.');throw e}try{return await fn()}finally{await rmdir(lock).catch(()=>{})}}
 function path(id){if(typeof id!=='string'||!ID.test(id))throw error(400,'Некорректный идентификатор снимка.');return join(directory,id+'.dump')}
 async function entries(){await ensure();const names=await readdir(directory);const values=[];for(const name of names){if(!name.endsWith('.dump'))continue;const id=name.slice(0,-5);if(!ID.test(id))continue;try{const s=await lstat(join(directory,name));values.push({id,created:new Date(s.mtimeMs).toISOString(),size:s.size,validFile:s.isFile()&&!s.isSymbolicLink()&&s.size>=5&&s.size<=MAX_POSTGRES_ARCHIVE_BYTES})}catch(e){if(e.code!=='ENOENT')throw e}}return values.sort((a,b)=>b.created.localeCompare(a.created)||a.id.localeCompare(b.id))}
 async function read(id){await ensure();const target=path(id);let file;try{const before=await lstat(target);if(!before.isFile()||before.isSymbolicLink()||before.size<5||before.size>MAX_POSTGRES_ARCHIVE_BYTES)throw error(400,'Снимок повреждён или имеет недопустимый размер.');file=await open(target,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));const info=await file.stat();if(!info.isFile()||info.size!==before.size||info.dev!==before.dev||info.ino!==before.ino)throw error(409,'Снимок изменился во время чтения.');const buffer=Buffer.alloc(info.size+1);let offset=0;while(offset<buffer.length){const part=await file.read(buffer,offset,buffer.length-offset,offset);if(!part.bytesRead)break;offset+=part.bytesRead}const after=await file.stat();if(offset!==info.size||after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw error(409,'Снимок изменился во время чтения.');const data=buffer.subarray(0,offset);if(!isPostgresArchive(data))throw error(400,'Снимок повреждён или не является архивом PostgreSQL.');return data}catch(e){if(e.code==='ENOENT')throw error(404,'Снимок не найден.');if(e.code==='ELOOP')throw error(400,'Снимок не может быть ссылкой.');throw e}finally{await file?.close()}}
 return {
  list:()=>serial(entries),
  save:archive=>serial(()=>withWriteLock(async()=>{if(!isPostgresArchive(archive)||archive.length>MAX_POSTGRES_ARCHIVE_BYTES)throw error(400,'Недопустимый архив PostgreSQL.');const list=await entries();if(list.length>=MAX_SNAPSHOTS||list.reduce((n,x)=>n+x.size,0)+archive.length>MAX_SNAPSHOT_TOTAL_BYTES)throw error(409,'Достигнут предел библиотеки снимков. Выгрузите и удалите ненужные копии.');const id=randomUUID(),target=path(id),temp=join(directory,'.'+id+'.part');let file;try{file=await open(temp,'wx',0o600);await file.writeFile(archive);await file.sync();await file.close();file=null;await link(temp,target);await unlink(temp).catch(()=>{});const s=await lstat(target);return {id,created:new Date(s.mtimeMs).toISOString(),size:s.size,validFile:true}}catch(e){await file?.close().catch(()=>{});await unlink(temp).catch(()=>{});throw e}})),
  read:id=>serial(()=>read(id)),
  delete:id=>serial(()=>withWriteLock(async()=>{await ensure();const target=path(id);try{const st=await lstat(target);if(!st.isFile()&&!st.isSymbolicLink())throw error(400,'Нельзя удалить объект этого типа.');await unlink(target)}catch(e){if(e.code==='ENOENT')throw error(404,'Снимок не найден.');throw e}}))
 };
}
