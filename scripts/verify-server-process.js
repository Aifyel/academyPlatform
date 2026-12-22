import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// A fresh private temporary profile is mandatory; never accept a user-data path.
export async function verifyServerProcess({root,runtime=process.execPath,timeoutMs=20000}={}){
 if(!root||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>120000)throw Error('Некорректные параметры проверки сервера.');
 const base=resolve(root),data=mkdtempSync(join(tmpdir(),'academy-process-check-'));let child,exited,started=false,timer;
 try{
  const localModule=join(base,'server','instance-identity.js');
  const {instanceIdentity}=existsSync(localModule)?await import(pathToFileURL(localModule).href):await import(new URL('../server/instance-identity.js',import.meta.url).href);
  const expected=instanceIdentity({root:base,dataDirectory:data,nodePath:runtime});
  child=spawn(runtime,[join(base,'server','index.js')],{cwd:base,env:{...process.env,PORT:'0',ACADEMY_DATA_DIR:data,ACADEMY_DISABLE_DOCKER_RUNNER:'1'},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let output='',diagnostic='',readyResolve,readyReject,exitedResolve;
  const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject});
  exited=new Promise(resolve=>{exitedResolve=resolve});
  child.once('spawn',()=>{started=true});
  child.on('error',error=>{readyReject(error);if(!started)exitedResolve({error})});
  child.once('exit',(code,signal)=>{readyReject(Error('Сервер завершился до готовности.'));exitedResolve({code,signal})});
  child.stdout.on('data',chunk=>{output=(output+chunk.toString()).slice(-16000);const match=output.match(/http:\/\/127\.0\.0\.1:(\d{1,5})\s*\|/);if(match&&Number(match[1])>0&&Number(match[1])<=65535)readyResolve(`http://127.0.0.1:${match[1]}`)});
  child.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk.toString()).slice(-8000)});
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Истекло время проверки сервера.')),timeoutMs)});
  try{
   const url=await Promise.race([ready,deadline]);
   const health=await Promise.race([fetch(url+'/api/health',{signal:AbortSignal.timeout(Math.min(timeoutMs,5000))}),deadline]);
   if(!health.ok)throw Error('Сервер не подтвердил готовность.');const info=await Promise.race([health.json(),deadline]);
   if(info.name!=='go-backend-academy'||info.status!=='ok'||info.identity!==expected)throw Error('Идентификатор или состояние запущенного сервера не совпадает.');
   const stop=await Promise.race([fetch(url+'/api/application/shutdown',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({confirmed:true}),signal:AbortSignal.timeout(Math.min(timeoutMs,5000))}),deadline]);
   if(stop.status!==202||(await Promise.race([stop.json(),deadline]))?.accepted!==true)throw Error('Сервер не принял штатную остановку.');
   const outcome=await Promise.race([exited,deadline]);if(outcome.error||outcome.code!==0||outcome.signal)throw Error('Сервер завершился с ошибкой.');
  }catch(error){throw Error(`${error.message}${diagnostic?' Подробности: '+diagnostic.slice(-1000):''}`)}
 }finally{
  clearTimeout(timer);
  if(child&&started&&child.exitCode===null&&child.signalCode===null){
   if(!child.kill('SIGKILL'))throw Error(`Не удалось остановить проверочный процесс. Временные данные оставлены: ${data}`);
   let limit;try{await Promise.race([exited,new Promise((_,reject)=>{limit=setTimeout(()=>reject(Error(`Остановка проверочного процесса не подтверждена. Временные данные оставлены: ${data}`)),5000)})])}finally{clearTimeout(limit)}
  }
  rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
}
