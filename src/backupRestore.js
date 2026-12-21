import {useEffect,useRef,useState} from 'react';
import {MAX_BACKUP_BYTES} from '../shared/backup-limits.js';
import {announceBackupImport} from './backupTabGuard.js';

// A lost response cannot establish whether the server committed the replacement.
export function useBackupRestore({onError,send=globalThis.fetch,timeoutMs=30000}={}){
 const [result,setResult]=useState({phase:'idle'}),lock=useRef(false);
 useEffect(()=>{const warn=e=>{if(lock.current){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[]);
 const restore=async event=>{
  const file=event.target.files?.[0];event.target.value='';if(!file||lock.current)return;
  if(file.size>MAX_BACKUP_BYTES){onError('Файл слишком большой: допустимо до 50 МиБ. Для больших данных используйте копию папки данных.');return}
  if(!confirm('Импорт заменит текущие данные академии. Закройте другие вкладки. Будет создан локальный снимок базы; также сохраните отдельную копию. Постоянный PostgreSQL и его архивы не входят в JSON и не будут восстановлены или заменены. Продолжить?'))return;
  lock.current=true;announceBackupImport();onError('');setResult({phase:'pending'});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await send('/api/backup/import',{method:'POST',headers:{'Content-Type':'application/json'},body:file,signal:controller.signal});
   const data=await response.json();
   if(response.ok&&data?.ok===true)setResult({phase:'success'});
   else if(([400,403,413,415].includes(response.status)||([409,503].includes(response.status)&&data?.restoreNotStarted===true))&&typeof data?.error==='string')setResult({phase:'rejected',message:data.error});
   else setResult({phase:'unknown'});
  }catch{setResult({phase:'unknown'})}finally{clearTimeout(timer);lock.current=false}
 };
 return {result,restore};
}
