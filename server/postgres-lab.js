import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const WORKER=fileURLToPath(new URL('./postgres-worker.js',import.meta.url));
const TOKEN=/^pg-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const error=(status,message,sessionEnded=false)=>({status,body:{ok:false,error:message,sessionEnded}});
function minimalEnv(){const env={};for(const key of ['SYSTEMROOT','SystemRoot','WINDIR','TEMP','TMP','TMPDIR'])if(process.env[key])env[key]=process.env[key];return env}
export function createPostgresLab({startupTimeout=20000,queryTimeout=5000,idleTimeout=600000}={}){
 let session=null,busy=false,idle=null,sequence=0;
 const cancelIdle=()=>{if(idle){clearTimeout(idle);idle=null}};
 const terminate=async child=>{
  if(child.exitCode!==null||child.signalCode!==null)return;
  await new Promise(resolve=>{let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);child.off('exit',finish);resolve()};child.once('exit',finish);const timer=setTimeout(finish,3000);try{if(!child.kill('SIGKILL'))finish()}catch{finish()}});
 };
 const end=async current=>{if(!current)return;cancelIdle();current.closing=true;await terminate(current.child);if(session===current&&(current.child.exitCode!==null||current.child.signalCode!==null))session=null};
 const armIdle=current=>{cancelIdle();idle=setTimeout(()=>{end(current)},idleTimeout);idle.unref?.()};
 const listen=(child,accept,timeout,signal)=>new Promise(resolve=>{
  let done=false;const finish=value=>{if(done)return;done=true;clearTimeout(timer);child.off('message',message);child.off('exit',exit);child.off('error',failed);signal?.removeEventListener('abort',aborted);resolve(value)};
  const message=value=>{if(accept(value))finish({kind:'message',value})},exit=()=>finish({kind:'exit'}),failed=()=>finish({kind:'exit'}),aborted=()=>finish({kind:'aborted'});
  const timer=setTimeout(()=>finish({kind:'timeout'}),timeout);child.on('message',message);child.once('exit',exit);child.once('error',failed);signal?.addEventListener('abort',aborted,{once:true});if(signal?.aborted)aborted();else if(child.exitCode!==null||child.signalCode!==null)exit();
 });
 const verify=token=>{if(typeof token!=='string'||!TOKEN.test(token))return error(400,'Некорректный идентификатор сессии.');if(!session)return error(410,'Сессия завершена. Данные временной базы потеряны.',true);if(session.token!==token)return error(409,'Другая сессия уже занята.');if(session.closing)return error(503,'Сессия завершается; попробуйте позже.',true);return null};
 return {
  async start(confirmed,{signal}={}){
   if(confirmed!==true)return error(400,'Подтвердите запуск временной лаборатории.');
   if(signal?.aborted)return error(400,'Запуск отменён.');
   if(busy||session)return error(409,'Лаборатория уже занята. Закройте прежнюю сессию или дождитесь её завершения.');
   busy=true;let current;
   try{
    const child=fork(WORKER,[],{execArgv:['--max-old-space-size=128'],stdio:['ignore','ignore','ignore','ipc'],env:minimalEnv()});
    current={child,token:'pg-'+randomUUID(),closing:false};session=current;
    child.on('error',()=>{});child.on('exit',()=>{if(session===current){cancelIdle();session=null}});
    const response=await listen(child,m=>m?.type==='ready'||m?.type==='startup-error',startupTimeout,signal);
    if(response.kind!=='message'||response.value.type!=='ready'){await end(current);return error(response.kind==='timeout'?504:503,'Не удалось запустить лабораторию. Данные временной базы недоступны.',true)}
    if(session!==current)return error(503,'Лаборатория остановлена при запуске.',true);
    armIdle(current);return {status:201,body:{ok:true,session:current.token,idleSeconds:Math.floor(idleTimeout/1000)}};
   }catch{if(current)await end(current);return error(503,'Не удалось запустить лабораторию.',true)}finally{busy=false}
  },
  status(token){const invalid=verify(token);if(invalid)return invalid;return {status:200,body:{ok:true,busy,idleSeconds:Math.floor(idleTimeout/1000)}}},
  async run(token,query,{signal}={}){
   const invalid=verify(token);if(invalid)return invalid;
   if(typeof query!=='string'||!query.trim()||query.length>10000)return error(400,'Введите SQL длиной не более 10 000 символов.');
   if(busy)return error(409,'Предыдущая команда ещё выполняется.');
   if(signal?.aborted)return error(400,'Команда отменена.');
   busy=true;const current=session;cancelIdle();const id=++sequence;
   try{
    const waiting=listen(current.child,m=>m?.type==='result'&&m.id===id,queryTimeout,signal);
    try{current.child.send({type:'query',id,query},()=>{})}catch{await end(current);return error(503,'Не удалось отправить команду; сессия завершена.',true)}
    const response=await waiting;
    if(response.kind!=='message'){await end(current);return error(response.kind==='timeout'?504:503,response.kind==='timeout'?'Превышено время команды. Сессия и все её данные удалены.':'Выполнение прервано. Сессия и все её данные удалены.',true)}
    if(session!==current)return error(410,'Сессия завершена. Данные временной базы потеряны.',true);
    armIdle(current);const {type,id:ignored,...body}=response.value;
    return {status:body.ok?200:400,body:body.ok?body:{...body,error:body.error+' Команды, выполненные ранее, могли изменить базу; незавершённую транзакцию может потребоваться откатить.'}};
   }finally{busy=false}
  },
  async stop(token){const invalid=verify(token);if(invalid)return invalid;if(busy)return error(409,'Команда ещё выполняется. Сначала дождитесь завершения или отмените её.');busy=true;try{const current=session;await end(current);return session===current?error(503,'Не удалось завершить процесс.'): {status:200,body:{ok:true}}}finally{busy=false}},
  async close(){if(session)await end(session)}
 };
}
