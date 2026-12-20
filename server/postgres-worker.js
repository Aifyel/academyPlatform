// Dedicated process; the database is in memory and discarded with the process.
import {PGlite} from '@electric-sql/pglite';
const MAX_ROWS=200,MAX_COLUMNS=50,MAX_BYTES=256*1024,MAX_CELL=4096,MAX_SETS=10;
function safeCell(value){
 if(value===null||value===undefined)return {value:null,truncated:false};
 if(typeof value==='number'||typeof value==='boolean')return {value:Number.isFinite(value)||typeof value==='boolean'?value:String(value),truncated:false};
 if(typeof value==='bigint')return {value:String(value),truncated:false};
 if(value instanceof Date)return {value:value.toISOString(),truncated:false};
 let text;
 if(value instanceof Uint8Array)text=`[байты: ${value.length}]`;
 else if(typeof value==='string')text=value;
 else {try{text=JSON.stringify(value,(_,v)=>typeof v==='bigint'?String(v):v)??String(value)}catch{text=String(value)}}
 if(text.length<=MAX_CELL)return {value:text,truncated:false};
 let end=MAX_CELL;if(/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end--;
 return {value:text.slice(0,end)+'…',truncated:true};
}
function bounded(results){
 let bytes=0,totalRows=0,truncated=results.length>MAX_SETS,cellsTruncated=false,columnsTruncated=false;
 const sets=[];
 for(const result of results.slice(0,MAX_SETS)){
  const fields=result.fields||[],columns=fields.slice(0,MAX_COLUMNS).map(f=>String(f.name).slice(0,MAX_CELL));
  if(fields.length>MAX_COLUMNS)columnsTruncated=true;
  bytes+=Buffer.byteLength(JSON.stringify(columns),'utf8');
  const rows=[];
  for(const row of result.rows||[]){
   if(totalRows>=MAX_ROWS){truncated=true;break}
   const cells=row.slice(0,MAX_COLUMNS).map(safeCell),values=cells.map(c=>c.value);
   const size=Buffer.byteLength(JSON.stringify(values),'utf8')+1;if(bytes+size>MAX_BYTES){truncated=true;break}
   bytes+=size;totalRows++;cellsTruncated ||= cells.some(c=>c.truncated);rows.push(values);
  }
  sets.push({command:String(result.command||'').slice(0,100),columns,rows,affectedRows:Number.isSafeInteger(result.affectedRows)?result.affectedRows:null});
  if(bytes>=MAX_BYTES){truncated=true;break}
 }
 return {sets,truncated,cellsTruncated,columnsTruncated};
}
try{
 const db=new PGlite();await db.waitReady;
 process.send?.({type:'ready'});
 process.on('message',async message=>{
  if(message?.type!=='query')return;
  try{const result=await db.exec(message.query,{rowMode:'array'});process.send?.({type:'result',id:message.id,ok:true,...bounded(result)})}
  catch(error){process.send?.({type:'result',id:message.id,ok:false,error:String(error?.message||error).slice(0,1000)})}
 });
}catch(error){process.send?.({type:'startup-error',error:'Не удалось запустить PostgreSQL WASM.'});process.exitCode=1}
