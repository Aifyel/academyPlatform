import {Worker} from 'node:worker_threads';
let active=false;
export async function runSQL(query,{signal}={}){
 if(typeof query!=='string'||query.length>10000||!query.trim())return {ok:false,error:'Введите запрос длиной не более 10000 символов.'};
 const text=query.trim().replace(/;\s*$/,'');
 if(!/^(SELECT|WITH)\b/i.test(text)||text.includes(';'))return {ok:false,error:'Поддерживается один SELECT или WITH без внутренних точек с запятой.'};
 if(signal?.aborted)return {ok:false,error:'Запрос отменён.'};
 if(active)return {ok:false,error:'Предыдущий запрос ещё выполняется.'};
 active=true;
 try{
  const worker=new Worker(new URL('./sql-worker.js',import.meta.url),{workerData:{query:text},resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  try{return await new Promise(resolve=>{
   let done=false;
   const finish=result=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);resolve(result)};
   const abort=()=>finish({ok:false,error:'Запрос отменён.'});
   const timer=setTimeout(()=>finish({ok:false,error:'Превышено время выполнения запроса.'}),3000);
   worker.on('message',finish);worker.on('error',()=>finish({ok:false,error:'Ошибка учебной SQL-среды.'}));worker.on('exit',()=>finish({ok:false,error:'Учебная SQL-среда остановлена.'}));
   signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  })}finally{await worker.terminate()}
 }finally{active=false}
}
