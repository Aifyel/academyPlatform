// A disposable local smoke check. It never opens the user's database or starts Docker.
// The program root defaults to the parent of this script's folder (source
// checkout or installed program); in a delivery layout where this script lies
// in the installer folder next to a sibling program/ folder, that sibling is
// checked. An explicit --root <program> always wins (the installer uses it
// for the staged program before anything reaches its destination).
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {verifyServerProcess} from './verify-server-process.js';
import assert from 'node:assert/strict';
function programRoot(){
 const rootArgIndex=process.argv.indexOf('--root');
 if(rootArgIndex!==-1){
  const value=process.argv[rootArgIndex+1];
  if(!value||value.startsWith('--'))throw Error('Укажите каталог программы после --root.');
  return resolve(value);
 }
 const scriptDir=fileURLToPath(new URL('.',import.meta.url));
 const packedProgram=resolve(join(scriptDir,'..','program'));
 return (existsSync(join(packedProgram,'server','app.js'))||existsSync(join(packedProgram,'portable.json')))?packedProgram:resolve(join(scriptDir,'..'));
}
// Go delivery (v2): runtime/node.exe is the single academy.exe carrying the
// UI and data layer itself; it self-verifies against a disposable data
// directory via --check, without any Node.js runtime on the machine.
{
 const root=programRoot();
 const manifestPath=join(root,'portable.json');
 if(existsSync(manifestPath)){
  let manifest=null;try{manifest=JSON.parse(readFileSync(manifestPath,'utf8'))}catch{}
  if(manifest?.engine==='go'){
   const exe=join(root,'runtime','node.exe');
   if(!existsSync(exe)){console.error('Проверка установки не пройдена: отсутствует встроенный backend (runtime/node.exe).');process.exit(1)}
   const {spawnSync}=await import('node:child_process');
   const r=spawnSync(exe,['--check'],{cwd:root,stdio:'inherit',windowsHide:true,timeout:240000});
   if(r.error||r.status!==0){console.error('Проверка установки не пройдена.');process.exit(1)}
   console.log('Проверка Go-сборки пройдена во временном каталоге. Docker, Go toolchain пользователя и браузер этой проверкой не подтверждаются.');
   process.exit(0);
  }
 }
}
const dir=mkdtempSync(join(tmpdir(),'academy-install-check-'));let app;
try{
 const root=programRoot();
 const {createApp}=await import(pathToFileURL(join(root,'server','app.js')).href);
 app=createApp(join(dir,'smoke.db'));await new Promise((resolve,reject)=>{app.server.once('error',reject);app.server.listen(0,'127.0.0.1',resolve)});const base=`http://127.0.0.1:${app.server.address().port}`;
 const html=await fetch(base+'/');assert.equal(html.status,200);assert.match(await html.text(),/<html/i);
 const get=async path=>{const r=await fetch(base+path);assert.equal(r.status,200,`${path}: ${r.status}`);return r.json()};
 const post=async(path,data,expected=200)=>{const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify(data)});assert.equal(r.status,expected,`${path}: ${r.status}`);return r.json()};
 assert.equal((await get('/api/health')).name,'go-backend-academy');assert.ok(Array.isArray((await get('/api/catalog')).lessons));
 const files=[{path:'main.go',content:'package main\n'}];const create=await fetch(base+'/api/go-projects',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({title:'Проверка установки',files})});assert.equal(create.status,201);const p=await create.json();
 const generation=(await get('/api/backup/generation')).generation;assert.match(generation,/^[a-f0-9-]{36}$/);
 const backup=await get('/api/backup');assert.ok(backup.data.go_projects.some(x=>x.id===p.id));const restore=await fetch(base+'/api/backup/import',{method:'POST',headers:{'content-type':'application/json',origin:base,'x-academy-data-generation':generation},body:JSON.stringify(backup)});assert.equal(restore.status,200);assert.notEqual((await get('/api/backup/generation')).generation,generation);assert.deepEqual((await get('/api/go-projects/'+p.id)).files,files);
 if(process.argv.includes('--full')){
  const sql=await post('/api/sql/run',{query:'SELECT 42 AS value'});assert.deepEqual(sql.rows,[[42]]);
  const pg=await post('/api/postgres/start',{confirmed:true},201);try{const result=await post('/api/postgres/run',{session:pg.session,query:'SELECT 42 AS value'});assert.deepEqual(result.sets[0].rows,[[42]])}finally{await post('/api/postgres/stop',{session:pg.session})}
  await verifyServerProcess({root});
 }
 console.log(`Проверка локального сервера, интерфейса, SQLite и резервной копии${process.argv.includes('--full')?', SQL, PGlite и отдельного процесса сервера':''} пройдена во временном каталоге. Docker, Go, браузер и Windows этой проверкой не подтверждаются.`);
}catch(error){console.error('Проверка установки не пройдена:',error.message);process.exitCode=1}
finally{if(app){if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.closeLabs();app.db.close()}rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
