// Each invocation owns a fresh, in-memory WebAssembly SQLite database.
import {parentPort,workerData} from 'node:worker_threads';
import initSqlJs from 'sql.js';
const setup=`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, total REAL NOT NULL, status TEXT NOT NULL);
INSERT INTO users VALUES(1,'Анна','Москва'),(2,'Илья','Томск'),(3,'Мария',NULL),(4,'Олег','Казань');
INSERT INTO orders VALUES(101,1,1200,'paid'),(102,1,450,'pending'),(103,2,900,'paid'),(104,3,0,'cancelled'),(105,2,2100,'paid');`;
const MAX_ROWS=200,MAX_BYTES=256*1024,MAX_CELL=4096;
try{
 const SQL=await initSqlJs();const db=new SQL.Database();db.run(setup);db.run('PRAGMA query_only=ON');
 const statement=db.prepare(workerData.query);const columns=statement.getColumnNames();
 if(columns.length>50)throw new Error('Слишком много столбцов (максимум 50)');
 let bytes=Buffer.byteLength(JSON.stringify(columns),'utf8'),truncationReason=null,cellsTruncated=false;
 const rows=[];
 while(statement.step()){
  if(rows.length>=MAX_ROWS){truncationReason='rows';break}
  let rowCellsTruncated=false;
  const row=statement.get().map(x=>{
   if(x instanceof Uint8Array)return `[BLOB: ${x.length} байт]`;
   if(typeof x==='string'&&x.length>MAX_CELL){rowCellsTruncated=true;let end=MAX_CELL;if(/[\uD800-\uDBFF]/.test(x[end-1])&&/[\uDC00-\uDFFF]/.test(x[end]))end--;return x.slice(0,end)+'…'}
   return x;
  });
  const size=Buffer.byteLength(JSON.stringify(row),'utf8')+1;
  if(bytes+size>MAX_BYTES){truncationReason='size';break}
  cellsTruncated ||= rowCellsTruncated;bytes+=size;rows.push(row);
 }
 statement.free();db.close();parentPort.postMessage({ok:true,columns,rows,truncated:truncationReason!==null,truncationReason,cellsTruncated});
}catch(e){parentPort.postMessage({ok:false,error:String(e.message||e).slice(0,1000)})}
