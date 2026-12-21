import {randomUUID} from 'node:crypto';
import {constants,openSync,closeSync,writeFileSync,readSync,fstatSync,lstatSync,fsyncSync,linkSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OP=/^[0-9a-f]{32}$/;
// A durable intent is a warning, not proof that a Docker operation has stopped.
export function createPersistentStopJournal(directory){
 const target=join(directory,'stop-intent.json');
 function read(databaseId){
  let st;try{st=lstatSync(target)}catch(e){if(e.code==='ENOENT')return null;throw e}
  if(!st.isFile()||st.isSymbolicLink()||st.size>512)throw Error('Повреждена отметка остановки PostgreSQL.');
  const fd=openSync(target,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{
   const info=fstatSync(fd);if(!info.isFile()||info.ino!==st.ino||info.dev!==st.dev||info.size!==st.size)throw Error('Отметка остановки изменилась.');
   const buf=Buffer.alloc(info.size+1);let n=0;while(n<buf.length){const got=readSync(fd,buf,n,buf.length-n,n);if(!got)break;n+=got}
   if(n!==info.size||fstatSync(fd).size!==info.size)throw Error('Отметка остановки изменилась.');
   const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)));
   if(!value||Array.isArray(value)||Object.keys(value).sort().join(',')!=='databaseId,operation,version'||value.version!==1||!UUID.test(value.databaseId)||value.databaseId!==databaseId||!OP.test(value.operation))throw Error('Повреждена отметка остановки PostgreSQL.');
   return {operation:value.operation};
  }finally{closeSync(fd)}
 }
 function mark(databaseId,operation){
  if(!UUID.test(databaseId)||!OP.test(operation))throw Error('Некорректная отметка остановки.');
  const tmp=join(directory,'.stop-'+randomUUID()+'.part');let fd;
  try{fd=openSync(tmp,'wx',0o600);writeFileSync(fd,JSON.stringify({version:1,databaseId,operation}),'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;linkSync(tmp,target);unlinkSync(tmp)}
  catch(e){if(fd!==undefined)try{closeSync(fd)}catch{}try{unlinkSync(tmp)}catch{}throw e}
 }
 function clear(databaseId,expected){
  const value=read(databaseId);if(!value||value.operation!==expected)throw Error('Отметка остановки изменилась.');
  unlinkSync(target);
 }
 return {read,mark,clear};
}
