import pg from 'pg';
const MAX_ROWS=200,MAX_COLUMNS=50,MAX_SETS=10,MAX_BYTES=256*1024,MAX_CELL=4096;
const failure=(status,error,extra={})=>({status,body:{ok:false,error,...extra}});
function cell(value){if(value===null||value===undefined)return {value:null};if(typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return {value};let text;if(Buffer.isBuffer(value))text=`[байты: ${value.length}]`;else if(value instanceof Date)text=Number.isNaN(value.valueOf())?'Invalid Date':value.toISOString();else if(typeof value==='string'||typeof value==='bigint')text=String(value);else{try{text=JSON.stringify(value,(_,v)=>typeof v==='bigint'?String(v):v)??String(value)}catch{text=String(value)}}if(text.length<=MAX_CELL)return {value:text};let end=MAX_CELL;if(/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end--;return {value:text.slice(0,end)+'…',truncated:true}}
function boundedQuery(client,text,makeQuery){return new Promise((resolve,reject)=>{
 const q=makeQuery(text),rows=new WeakMap();let bytes=0,count=0,truncated=false,cellsTruncated=false,columnsTruncated=false;
 q.on('row',(row,meta)=>{if(count>=MAX_ROWS){truncated=true;return}const cells=row.slice(0,MAX_COLUMNS).map(cell),values=cells.map(c=>c.value),size=Buffer.byteLength(JSON.stringify(values));if(bytes+size>MAX_BYTES){truncated=true;return}bytes+=size;count++;cellsTruncated ||= cells.some(c=>c.truncated);if(!rows.has(meta))rows.set(meta,[]);rows.get(meta).push(values)});
 q.on('error',reject);q.on('end',result=>{const all=Array.isArray(result)?result:[result];if(all.length>MAX_SETS)truncated=true;const sets=all.slice(0,MAX_SETS).map(r=>{if(r.fields.length>MAX_COLUMNS)columnsTruncated=true;return {command:r.command||'',columns:r.fields.slice(0,MAX_COLUMNS).map(f=>String(f.name).slice(0,MAX_CELL)),rows:rows.get(r)||[],affectedRows:Number.isSafeInteger(r.rowCount)?r.rowCount:null}});resolve({sets,truncated,cellsTruncated,columnsTruncated})});
 try{client.query(q)}catch(e){reject(e)}
})}
// Each slot owns a single PostgreSQL session, and therefore its own transaction state.
export function createDockerSql({port,password,database='academy',makeClient=config=>new pg.Client(config),makeQuery=text=>new pg.Query({text,rowMode:'array'}),timeout=15000}={}){
 const slots=new Map([['A',{client:null,busy:false,controller:null}],['B',{client:null,busy:false,controller:null}]]);let closed=false;
 function destroy(slot){const c=slot.client;slot.client=null;if(c){try{c.connection?.stream?.destroy()}catch{}try{Promise.resolve(c.end()).catch(()=>{})}catch{}}}
 async function run(name,text,{signal}={}){
  const slot=slots.get(name);if(closed)return failure(409,'SQL-подключения закрыты; завершите или повторите удаление контейнера.');if(!slot)return failure(400,'Выберите подключение A или B.');if(typeof text!=='string'||!text.trim()||text.length>10000)return failure(400,'Введите SQL длиной не более 10 000 символов.');if(slot.busy)return failure(409,'Подключение уже выполняет запрос.');if(signal?.aborted)return failure(400,'Запрос отменён до выполнения.');
  slot.busy=true;const controller=new AbortController();slot.controller=controller;const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();let timer;
  try{
   let reason='cancel';const cancelled=new Promise((_,reject)=>{const interrupted=()=>{destroy(slot);reject(Object.assign(new Error('interrupted'),{interrupted:true,reason}))};controller.signal.addEventListener('abort',interrupted,{once:true});if(controller.signal.aborted)interrupted()});
   timer=setTimeout(()=>{reason='timeout';controller.abort()},timeout);
   const work=(async()=>{if(controller.signal.aborted)throw Error('cancelled');if(!slot.client){const client=makeClient({host:'127.0.0.1',port,user:'academy',database,password,connectionTimeoutMillis:5000});slot.client=client;client.on('error',()=>{if(slot.client===client)destroy(slot)});client.on('end',()=>{if(slot.client===client)slot.client=null});await client.connect();if(slot.client!==client)throw Error('connection lost')}return boundedQuery(slot.client,text,makeQuery)})();
   const data=await Promise.race([work,cancelled]);return {status:200,body:{ok:true,...data}};
  }catch(e){if(e.interrupted)return failure(e.reason==='timeout'?504:499,e.reason==='timeout'?'Превышено время запроса. Соединение закрыто; результат мог измениться, а незавершённая транзакция будет отменена после обнаружения разрыва сервером.':'Запрос отменён. Соединение закрыто; результат мог измениться, а незавершённая транзакция будет отменена после обнаружения разрыва сервером.',{connectionReset:true});
   // PostgreSQL errors have SQLSTATE; network and protocol errors leave the result uncertain.
   if(e instanceof pg.DatabaseError&&typeof e.code==='string'&&/^[0-9A-Z]{5}$/.test(e.code)&&!e.code.startsWith('08')&&e.severity!=='FATAL'&&e.severity!=='PANIC')return failure(400,String(e.message||'Ошибка SQL').slice(0,1000)+' Проверьте состояние транзакции и ранее выполненных команд.');
   destroy(slot);return failure(503,'Соединение потеряно. Результат запроса может быть неизвестен; сервер отменит незавершённую транзакцию после обнаружения разрыва.',{connectionReset:true});
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);slot.busy=false;slot.controller=null}
 }
 function reset(name){const slot=slots.get(name);if(!slot)return failure(400,'Выберите подключение A или B.');slot.controller?.abort();destroy(slot);return {status:200,body:{ok:true,connectionReset:true}}}
 function close(){closed=true;for(const slot of slots.values()){slot.controller?.abort();destroy(slot)}}
 return {run,reset,close};
}
