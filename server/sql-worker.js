// Each invocation owns a fresh, in-memory WebAssembly SQLite database.
import {parentPort,workerData} from 'node:worker_threads';
import initSqlJs from 'sql.js';
const setup=`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, total REAL NOT NULL, status TEXT NOT NULL);
INSERT INTO users VALUES(1,'Анна','Москва'),(2,'Илья','Томск'),(3,'Мария',NULL),(4,'Олег','Казань');
INSERT INTO orders VALUES(101,1,1200,'paid'),(102,1,450,'pending'),(103,2,900,'paid'),(104,3,0,'cancelled'),(105,2,2100,'paid');`;
try{
 const SQL=await initSqlJs();const db=new SQL.Database();db.run(setup);
 const statement=db.prepare(workerData.query);const columns=statement.getColumnNames();
 if(columns.length>50)throw new Error('Слишком много столбцов (максимум 50)');
 const rows=[];while(statement.step()&&rows.length<201)rows.push(statement.get().map(x=>x instanceof Uint8Array?`[BLOB: ${x.length} байт]`:x));
 statement.free();db.close();parentPort.postMessage({ok:true,columns,rows:rows.slice(0,200),truncated:rows.length>200});
}catch(e){parentPort.postMessage({ok:false,error:String(e.message||e).slice(0,1000)})}
