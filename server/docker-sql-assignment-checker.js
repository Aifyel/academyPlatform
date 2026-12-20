import pg from 'pg';
import {createDockerPostgres} from './docker-postgres.js';
import {validSqlQuery} from './sql-assignments.js';
import {canonical} from './sql-result.js';

// The database container is disposable, but Docker and PostgreSQL are not a verified
// sandbox for hostile SQL. Every execution gets a fresh container and credentials.
const MAX_ROWS=200,MAX_COLUMNS=50,MAX_BYTES=256*1024;
function collect(client,text,makeQuery){return new Promise((resolve,reject)=>{
 let bytes=0,count=0,failed=false;const rows=[];let query;
 const fail=e=>{if(failed)return;failed=true;try{client.connection?.stream?.destroy()}catch{}reject(e)};
 try{query=makeQuery(text);query.on('row',(row,meta)=>{if(failed)return;try{
  if(++count>MAX_ROWS||meta.fields.length>MAX_COLUMNS||!Array.isArray(row))throw Error('Результат превышает ограничения.');
  const encoded=JSON.stringify(row.map(v=>canonical(v)));bytes+=Buffer.byteLength(encoded);if(bytes>MAX_BYTES)throw Error('Результат превышает ограничения.');rows.push(encoded);
 }catch(e){fail(e)}});query.once('error',fail);query.once('end',result=>{if(failed)return;try{if(Array.isArray(result)||result.command!=='SELECT'||result.fields.length>MAX_COLUMNS)throw Error('Ожидается один SELECT с допустимым числом столбцов.');const columns=result.fields.map(f=>String(f.name));if(Buffer.byteLength(JSON.stringify(columns))+bytes>MAX_BYTES)throw Error('Результат превышает ограничения.');resolve({columns,rows})}catch(e){fail(e)}});client.query(query)}catch(e){fail(e)}
})}
export function createDockerSqlAssignmentChecker({lab=createDockerPostgres(),makeClient=config=>new pg.Client(config),makeQuery=text=>new pg.Query({text,values:[],queryMode:'extended',rowMode:'array'}),timeout=180000,queryTimeout=15000}={}){
 let busy=false,closed=false,pending=null,current=null,controller=null;
 async function cleanup(){if(!pending)return true;try{const r=await lab.stop(pending);if(r.status===200||r.status===410){pending=null;return true}}catch{}return false}
 async function execute(fixture,query,signal){
  if(signal.aborted)throw Object.assign(Error('Проверка отменена.'),{cancelled:true});
  const started=await lab.start(true,{signal});if(started.body?.session)pending=started.body.session;
  if(started.status!==201)throw Object.assign(Error(started.body?.error||'Docker PostgreSQL недоступен.'),{unavailable:true});
  const {port,password}=started.body;let client;let timer,abort;
  try{
   client=makeClient({host:'127.0.0.1',port,user:'academy',database:'academy',password,connectionTimeoutMillis:5000});client.on('error',()=>{});
   const cancelled=new Promise((_,reject)=>{abort=()=>{try{client.connection?.stream?.destroy()}catch{}reject(Object.assign(Error('Проверка прервана.'),{cancelled:true}))};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()});
   const work=(async()=>{await client.connect();await client.query(`SET statement_timeout = ${Math.max(1,Math.min(60000,Math.floor(queryTimeout)))}; SET lock_timeout = 5000`);await client.query(fixture.setup);await client.query('BEGIN READ ONLY');return collect(client,query,makeQuery)})();
   // A broken stream may not immediately settle a connect/query promise.
   const timed=new Promise((_,reject)=>{timer=setTimeout(()=>{try{client.connection?.stream?.destroy()}catch{}reject(Object.assign(Error('Превышено время SQL.'),{timedOut:true}))},queryTimeout)});
   return await Promise.race([work,cancelled,timed]);
  }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);try{client?.connection?.stream?.destroy()}catch{}try{await Promise.race([Promise.resolve(client?.end()).catch(()=>{}),new Promise(r=>setTimeout(r,1000))])}catch{}}
 }
 async function check(task,query,{signal}={}){
  if(!validSqlQuery(query))return {status:'Query Error',message:'Введите один SELECT или WITH длиной до 10 000 символов.'};
  if(closed||busy)return {status:'Runner Unavailable',message:'Другая SQL-проверка выполняется или завершается.'};if(signal?.aborted)return {status:'Runner Unavailable',message:'Проверка отменена.'};
  busy=true;controller=new AbortController();const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();let expired=false;const timer=setTimeout(()=>{expired=true;controller.abort()},timeout);
  current=(async()=>{let result={status:'Internal Error',message:'Не удалось проверить SQL-задание.'};
   try{if(!await cleanup())return {status:'Runner Unavailable',message:'Не удалось удалить контейнер предыдущей SQL-проверки. Проверьте Docker Desktop; следующая попытка повторит очистку.',cleanupPending:true};
    for(let i=0;i<task.cases.length;i++){
     let expected,actual;
     try{expected=await execute(task.cases[i],task.cases[i].expected,controller.signal)}catch(e){if(e.unavailable||e.cancelled||e.timedOut)throw e;return {status:'Internal Error',message:'Эталон SQL-задания не выполнился или превысил лимиты.'}}finally{if(!await cleanup())throw Object.assign(Error('Не удалось удалить контейнер.'),{cleanupPending:true})}
     try{actual=await execute(task.cases[i],query,controller.signal)}catch(e){if(e.code==='57014')e.timedOut=true;if(e.unavailable||e.cancelled||e.timedOut)throw e;return {status:'Query Error',message:'Запрос не выполнен или его результат превышает ограничения: '+String(e.message||e).slice(0,700).toWellFormed()}}finally{if(!await cleanup())throw Object.assign(Error('Не удалось удалить контейнер.'),{cleanupPending:true})}
     const er=task.ordered?expected.rows:[...expected.rows].sort(),ar=task.ordered?actual.rows:[...actual.rows].sort();
     if(expected.columns.length!==actual.columns.length||(task.checkColumns&&JSON.stringify(expected.columns)!==JSON.stringify(actual.columns))||JSON.stringify(er)!==JSON.stringify(ar))return {status:'Wrong Answer',message:`Результат не совпал на наборе ${i+1} из ${task.cases.length}.`};
    }result={status:'Accepted',message:`Результат совпал на всех наборах: ${task.cases.length}.`};
   }catch(e){if(e.cleanupPending)result={status:'Runner Unavailable',message:'Не удалось подтвердить удаление контейнера SQL-проверки. Проверьте Docker Desktop; следующая попытка повторит очистку.',cleanupPending:true};else if(expired||e.timedOut)result={status:'Time Limit Exceeded',message:'Превышено время проверки SQL.'};else if(e.cancelled)result={status:'Runner Unavailable',message:'Проверка отменена.'};else if(e.unavailable)result={status:'Runner Unavailable',message:String(e.message).slice(0,700).toWellFormed()};}
   return result;
  })();try{return await current}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller=null;current=null;busy=false}
 }
 async function close(){closed=true;controller?.abort();if(current)await current;await cleanup();await lab.close()}
 return {check,close};
}
