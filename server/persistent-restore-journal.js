import {randomUUID} from 'node:crypto';
import {constants,openSync,closeSync,writeFileSync,readSync,fstatSync,lstatSync,fsyncSync,linkSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OP=/^[0-9a-f]{32}$/;
// This intent cannot prove whether Docker or pg_restore is still running.
export function createPersistentRestoreJournal(directory){
 const target=join(directory,'restore-intent.json');
 function read(databaseId){
  let st;try{st=lstatSync(target)}catch(e){if(e.code==='ENOENT')return null;throw e}
  if(!st.isFile()||st.isSymbolicLink()||st.size>512)throw Error('Повреждена отметка восстановления PostgreSQL.');
  const fd=openSync(target,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{
   const info=fstatSync(fd);if(!info.isFile()||info.ino!==st.ino||info.dev!==st.dev||info.size!==st.size)throw Error('Отметка восстановления изменилась.');
   const buf=Buffer.alloc(info.size+1);let n=0;while(n<buf.length){const got=readSync(fd,buf,n,buf.length-n,n);if(!got)break;n+=got}if(n!==info.size||fstatSync(fd).size!==info.size)throw Error('Отметка восстановления изменилась.');
   const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)));
   if(!value||Array.isArray(value)||Object.keys(value).sort().join(',')!=='databaseId,operation,version'||value.version!==1||!UUID.test(value.databaseId)||value.databaseId!==databaseId||!OP.test(value.operation))throw Error('Повреждена отметка восстановления PostgreSQL.');
   return {operation:value.operation,pending:'academy_pending_'+value.operation,restored:'academy_restored_'+value.operation};
  }finally{closeSync(fd)}
 }
 function mark(databaseId,operation){
  if(!UUID.test(databaseId)||!OP.test(operation))throw Error('Некорректная отметка восстановления.');
  const tmp=join(directory,'.restore-'+randomUUID()+'.part');let fd;
  try{fd=openSync(tmp,'wx',0o600);writeFileSync(fd,JSON.stringify({version:1,databaseId,operation}),'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;linkSync(tmp,target);unlinkSync(tmp)}
  catch(e){if(fd!==undefined)try{closeSync(fd)}catch{}try{unlinkSync(tmp)}catch{}throw e}
 }
 function clear(databaseId,expected){
  const value=read(databaseId);if((value?.operation??null)!==expected)throw Error('Отметка восстановления изменилась. Обновите список и проверьте состояние.');
  if(value)unlinkSync(target);
 }
 return {read,mark,clear};
}
