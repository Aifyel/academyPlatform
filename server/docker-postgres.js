import {randomBytes,randomUUID} from 'node:crypto';
import {command} from './runner.js';
import {createDockerSql} from './docker-postgres-sql.js';
import {transferCommand,MAX_POSTGRES_ARCHIVE_BYTES,isPostgresArchive} from './docker-postgres-transfer.js';

// This is a disposable learning database, not a sandbox for hostile SQL.
const IMAGE='postgres:17';
const tokenPattern=/^pgdocker-[a-f0-9-]{36}$/;
const localEndpoint=value=>typeof value==='string'&&(/^(?:unix:\/\/\/)[^\s?#]+$/i.test(value)||/^npipe:\/\/\/\/\.\/pipe\/[a-z0-9_.-]+$/i.test(value));
const result=(status,body)=>({status,body});
const failure=(status,error,extra={})=>result(status,{ok:false,error,...extra});
function pinnedEnv(){const env={...process.env};for(const key of Object.keys(env))if(['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].includes(key.toUpperCase()))delete env[key];return env}
export function createDockerPostgres({runCommand=command,readyTimeout=90000,delay=ms=>new Promise(r=>setTimeout(r,ms)),createSql=createDockerSql,runTransfer=transferCommand,journal}={}){
 let current=null,busy=false,closed=false,closing=null,activeQueries=0;
 const docker=(endpoint,args,opts={})=>runCommand('docker',['--host',endpoint,...args],{...opts,env:pinnedEnv()});
 async function endpoint(){
  if(process.env.DOCKER_HOST&&process.env.DOCKER_CONTEXT)return null;
  let value=process.env.DOCKER_HOST;
  if(!value){const context=await runCommand('docker',['context','inspect','--format','{{(index .Endpoints "docker").Host}}'],{timeout:5000,maxOutput:2000});if(context.code!==0||context.failed||context.timedOut)return null;value=context.output.trim()}
  if(!localEndpoint(value))return null;
  const info=await docker(value,['info','--format','{{.ServerVersion}}'],{timeout:5000,maxOutput:2000});return info.code===0&&!info.failed&&!info.timedOut?value:null;
 }
 async function preflight(){const host=await endpoint();if(!host)return {available:false,message:'Локальный Docker Desktop недоступен или выбран нелокальный endpoint.'};const image=await docker(host,['image','inspect',IMAGE],{timeout:5000,maxOutput:2000});return image.code===0&&!image.failed&&!image.timedOut?{available:true,host,image:IMAGE}:{available:false,host,image:IMAGE,canDownload:true,message:`Локальный образ ${IMAGE} не найден.`}}
 const recoveryStatus=()=>({available:false,recoveryPending:true,message:'Найдена незавершённая временная база. Её удаление уничтожит временные данные. Проверьте Docker и подтвердите очистку.'});
 function acquire(){try{return !journal||journal.acquire()}catch{return false}}
 function release(){if(journal)try{journal.release()}catch{}}
 function journalState(){try{return {record:journal?.read()||null}}catch{return {invalid:true}}}
 async function absent(host,name){try{const r=await docker(host,['ps','-a','--filter',`name=^/${name}$`,'--format','{{.Names}}'],{timeout:5000,maxOutput:2000});return r.code===0&&!r.failed&&!r.timedOut&&!r.truncated&&!String(r.output||'').trim()}catch{return false}}
 async function absentId(host,id){try{const r=await docker(host,['ps','-a','--no-trunc','--filter',`id=${id}`,'--format','{{.ID}}'],{timeout:5000,maxOutput:2000});return r.code===0&&!r.failed&&!r.timedOut&&!r.truncated&&!String(r.output||'').trim()}catch{return false}}
 // Names can be reused between operations. Never delete by name: check labels
 // and remove the exact ID reported by Docker. Labels are not authentication.
 async function removeOwned(host,name,knownId,assertJournal=()=>{}){
  try{
   const inspect=await docker(host,['inspect','--format','{{.Id}} {{index .Config.Labels "academy.component"}} {{index .Config.Labels "academy.session"}}',knownId||name],{timeout:5000,maxOutput:1000});
   if(inspect.code===0&&!inspect.failed&&!inspect.timedOut&&!inspect.truncated){
    const m=/^([a-f0-9]{64}) postgres-lab (academy-pg-[a-f0-9]{24})$/.exec(String(inspect.output||'').trim());
    if(!m||m[2]!==name||(knownId&&m[1]!==knownId))return {ok:false,foreign:true};
    assertJournal();
    const removed=await docker(host,['rm','-f',m[1]],{timeout:15000,maxOutput:2000});
    if(removed.code===0&&!removed.failed&&!removed.timedOut&&!removed.truncated)return {ok:true};
    return {ok:await absentId(host,m[1])};
   }
   return {ok:knownId?await absentId(host,knownId):await absent(host,name)};
  }catch{return {ok:false}}
 }
 async function recover(confirmed){
  if(confirmed!==true)return failure(400,'Подтвердите удаление незавершённой временной базы.');
  if(closed||busy||current)return failure(409,'Лаборатория занята; завершите текущую сессию.');
  if(!journal)return failure(409,'Журнал восстановления недоступен.');
  if(!acquire())return failure(409,'Лаборатория занята другим экземпляром или блокировка недоступна.',{recoveryPending:true});
  busy=true;try{const state=journalState();if(state.invalid)return failure(503,'Журнал повреждён. Проверьте Docker и папку данных вручную.',{recoveryPending:true});if(!state.record)return result(200,{ok:true});const {endpoint:host,name}=state.record;
   const removed=await removeOwned(host,name,state.record.containerId,()=>journal.assertCurrent(state.record));
   if(removed.foreign)return failure(409,'Принадлежность контейнера не подтверждена. Ничего не удалено; проверьте Docker вручную.',{recoveryPending:true});
   if(!removed.ok)return failure(503,'Удаление контейнера не подтверждено.',{recoveryPending:true});
   journal.clear(state.record);return result(200,{ok:true});
  }catch{return failure(503,'Очистка не подтверждена. Проверьте Docker и повторите.',{recoveryPending:true})}finally{release();busy=false}
 }
 async function remove(s){s.cleanupPending=true;let record;if(journal){try{record=journal.read();if(!record||record.endpoint!==s.host||record.name!==s.name||(record.containerId&&record.containerId!==s.containerId))return false}catch{return false}}const removed=await removeOwned(s.host,s.name,s.containerId,()=>journal?.assertCurrent(record));if(!removed.ok)return false;if(journal){try{journal.clear(record)}catch{return false}}if(current===s)current=null;release();return true}
 const verify=token=>{if(typeof token!=='string'||!tokenPattern.test(token))return failure(400,'Некорректный идентификатор сессии.');if(!current)return failure(410,'Сессия отсутствует.',{sessionEnded:true});if(current.token!==token)return failure(409,'Активна другая сессия.');return null};
 return {
  async status(){if(!current&&journal){const state=journalState();if(state.invalid)return result(200,{...recoveryStatus(),message:'Журнал временной базы повреждён. Проверьте Docker и папку данных вручную.',busy,sessionActive:false});if(state.record)return result(200,{...recoveryStatus(),...(!state.record.containerId?{identityUnbound:true,message:'Журнал не содержит ID контейнера. Переименованный контейнер может остаться незамеченным; проверьте Docker Desktop вручную перед очисткой.'}:{}),busy,sessionActive:false})}const ready=await preflight();const {host,...publicState}=ready;return result(200,{...publicState,busy,sessionActive:!!current})},
  recover,
  async prepare(confirmed){if(confirmed!==true)return failure(400,'Подтвердите загрузку образа.');if(closed||busy||current)return failure(409,'Лаборатория занята.');if(!acquire())return failure(409,'Лаборатория занята другим экземпляром.');busy=true;try{const state=journalState();if(state.invalid||state.record)return failure(409,'Сначала проверьте и очистите незавершённую базу.',{recoveryPending:true});const ready=await preflight();if(ready.available)return result(200,{ok:true,image:IMAGE});if(!ready.canDownload)return failure(503,ready.message);const pull=await docker(ready.host,['pull',IMAGE],{timeout:600000,maxOutput:5000});if(pull.code!==0||pull.failed||pull.timedOut)return failure(503,'Не удалось загрузить образ PostgreSQL.');const verified=await preflight();if(!verified.available)return failure(503,'Образ не найден после загрузки.');return result(200,{ok:true,image:IMAGE})}finally{release();busy=false}},
  async start(confirmed,{signal}={}){
   if(confirmed!==true)return failure(400,'Подтвердите запуск временной базы.');if(closed)return failure(503,'Приложение завершает работу.');if(busy||current)return failure(409,'Лаборатория занята.');if(signal?.aborted)return failure(400,'Запуск отменён.');if(!acquire())return failure(409,'Лаборатория занята другим экземпляром или блокировка недоступна.');busy=true;let s;
   try{
    const state=journalState();if(state.invalid||state.record)return failure(409,'Сначала проверьте и очистите незавершённую базу.',{recoveryPending:true});
    const ready=await preflight();if(!ready.available)return failure(503,ready.message,{canDownload:!!ready.canDownload});if(signal?.aborted)return failure(400,'Запуск отменён.');
    const proposed={host:ready.host,name:'academy-pg-'+randomBytes(12).toString('hex'),token:'pgdocker-'+randomUUID(),password:randomBytes(24).toString('hex'),port:null};if(journal)journal.start(proposed.host,proposed.name);s=proposed;current=s;
    const args=['run','-d','--name',s.name,'--label','academy.component=postgres-lab','--label',`academy.session=${s.name}`,'--pull=never','--restart=no','--memory=512m','--memory-swap=512m','--cpus=1','--pids-limit=128','--publish','127.0.0.1::5432','--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=256m','--env','POSTGRES_USER=academy','--env','POSTGRES_DB=academy','--env',`POSTGRES_PASSWORD=${s.password}`,IMAGE];
    const started=await docker(s.host,args,{timeout:30000,maxOutput:2000});
    // Docker normally prints one full container ID. Preserve it for this active
    // session so renaming or reusing its name cannot redirect later commands.
    const ids=String(started.output||'').split(/\r?\n/).map(x=>x.trim()).filter(x=>/^[a-f0-9]{64}$/.test(x));
    if(ids.length===1&&!started.truncated)s.containerId=ids[0];
    if(s.containerId&&journal){try{journal.bindContainer(s.host,s.name,s.containerId)}catch{s.cleanupPending=true;return failure(503,'Не удалось сохранить ID контейнера в журнале. Проверьте Docker Desktop и повторите очистку.',{cleanupPending:true,session:s.token})}}
    if(started.code!==0||started.failed||started.timedOut||signal?.aborted){const removed=await remove(s);return failure(503,removed?'Контейнер не запущен или запуск отменён.':'Не удалось подтвердить удаление контейнера; проверьте Docker Desktop.',{cleanupPending:!removed,...(!removed?{session:s.token}:{})})}
    if(!s.containerId){s.cleanupPending=true;return failure(503,'Docker не вернул однозначный ID контейнера. Проверьте Docker Desktop и повторите очистку.',{cleanupPending:true,session:s.token})}
    const ownership=await docker(s.host,['inspect','--format','{{.Id}} {{index .Config.Labels "academy.component"}} {{index .Config.Labels "academy.session"}}',s.containerId],{timeout:5000,maxOutput:1000});
    const owned=/^([a-f0-9]{64}) postgres-lab (academy-pg-[a-f0-9]{24})$/.exec(String(ownership.output||'').trim());
    if(ownership.code!==0||ownership.failed||ownership.timedOut||ownership.truncated||!owned||owned[1]!==s.containerId||owned[2]!==s.name){s.cleanupPending=true;return failure(503,'Не подтверждена принадлежность контейнера. Проверьте Docker Desktop и повторите очистку.',{cleanupPending:true,session:s.token})}
    const deadline=Date.now()+readyTimeout;let port;
    while(Date.now()<deadline&&!signal?.aborted){const check=await docker(s.host,['exec',s.containerId,'pg_isready','-U','academy','-d','academy'],{timeout:5000,maxOutput:1000});if(check.code===0&&!check.failed&&!check.timedOut){const mapping=await docker(s.host,['port',s.containerId,'5432/tcp'],{timeout:5000,maxOutput:1000});const match=/^127\.0\.0\.1:(\d{1,5})\s*$/.exec(mapping.output||'');if(mapping.code===0&&match&&Number(match[1])>0&&Number(match[1])<=65535){port=Number(match[1]);break}}await delay(500)}
    if(!port||signal?.aborted){const removed=await remove(s);return failure(503,removed?'PostgreSQL не готов или запуск отменён; контейнер удалён.':'Не удалось подтвердить удаление контейнера; проверьте Docker Desktop.',{cleanupPending:!removed,...(!removed?{session:s.token}:{})})}
    s.port=port;s.sql=createSql({port,password:s.password});return result(201,{ok:true,session:s.token,host:'127.0.0.1',port,user:'academy',database:'academy',password:s.password});
   }catch{if(s){const removed=await remove(s);if(!removed)return failure(503,'Не удалось подтвердить удаление контейнера; проверьте Docker Desktop.',{cleanupPending:true,session:s.token})}return failure(503,'Не удалось запустить PostgreSQL.')}finally{if(!current)release();busy=false}
  },
  async session(token){const invalid=verify(token);if(invalid)return invalid;if(busy)return failure(409,'Операция выполняется.');const s=current;if(s.cleanupPending)return result(200,{ok:true,cleanupPending:true});busy=true;try{const check=await docker(s.host,['inspect','--format','{{.State.Running}}',s.containerId],{timeout:5000,maxOutput:1000});if(check.code!==0||check.failed||check.timedOut)return failure(503,'Не удалось проверить контейнер; состояние базы неизвестно.');if(check.output.trim()!=='true')return failure(503,'Контейнер остановлен. Завершите сессию для очистки.');return result(200,{ok:true,host:'127.0.0.1',port:s.port,user:'academy',database:'academy',password:s.password,restoreUncertain:!!s.restoreUncertain})}finally{busy=false}},
  async query(token,slot,query,{signal}={}){const invalid=verify(token);if(invalid)return invalid;if(current.cleanupPending)return failure(409,'Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.',{cleanupPending:true});if(closed||busy||!current.sql||current.restoreUncertain)return failure(409,'База недоступна во время операции или после прерванного восстановления.');activeQueries++;try{return await current.sql.run(slot,query,{signal})}finally{activeQueries--}},
  async reset(token,slot){const invalid=verify(token);if(invalid)return invalid;if(current.cleanupPending)return failure(409,'Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.',{cleanupPending:true});if(closed||busy||!current.sql||current.restoreUncertain)return failure(409,'База недоступна во время операции или после прерванного восстановления.');return current.sql.reset(slot)},
  async archive(token,{signal}={}){
   const invalid=verify(token);if(invalid)return invalid;if(current.cleanupPending)return failure(409,'Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.',{cleanupPending:true});if(closed||busy||activeQueries||!current.sql||current.restoreUncertain)return failure(409,'База занята или недоступна. Дождитесь завершения SQL-запросов.');if(signal?.aborted)return failure(400,'Экспорт отменён.');
   busy=true;const s=current;try{const args=['--host',s.host,'exec','--env',`PGPASSWORD=${s.password}`,s.containerId,'pg_dump','--host=127.0.0.1','--username=academy','--dbname=academy','--format=custom','--no-owner','--no-acl'];const r=await runTransfer('docker',args,{signal,env:pinnedEnv(),maxOutput:MAX_POSTGRES_ARCHIVE_BYTES});if(r.code!==0||r.failed||r.aborted||r.timedOut||r.truncated||!isPostgresArchive(r.output))return failure(503,r.truncated?'Архив превышает 16 МиБ и не сохранён.':'Экспорт не завершён. Архив не сохранён.');return {status:200,archive:r.output}}catch{return failure(503,'Не удалось экспортировать базу.')}finally{busy=false}
  },
  async restore(token,archive,confirmed,{signal}={}){
   const invalid=verify(token);if(invalid)return invalid;if(current.cleanupPending)return failure(409,'Очистка не подтверждена. Проверьте Docker Desktop и повторите удаление.',{cleanupPending:true});if(confirmed!==true)return failure(400,'Подтвердите восстановление.');if(!isPostgresArchive(archive)||archive.length>MAX_POSTGRES_ARCHIVE_BYTES)return failure(400,'Ожидается архив PostgreSQL custom до 16 МиБ.');if(closed||busy||activeQueries||!current.sql||current.restoreUncertain)return failure(409,'База занята или недоступна. Дождитесь завершения SQL-запросов.');if(signal?.aborted)return failure(400,'Восстановление отменено до запуска.');
   busy=true;const s=current;s.sql.close();try{const args=['--host',s.host,'exec','-i','--env',`PGPASSWORD=${s.password}`,s.containerId,'pg_restore','--host=127.0.0.1','--username=academy','--dbname=academy','--exit-on-error','--single-transaction','--no-owner','--no-acl'];const r=await runTransfer('docker',args,{input:archive,signal,env:pinnedEnv(),maxOutput:65536});if(r.code!==0||r.failed||r.aborted||r.timedOut||r.truncated){if(r.started!==false){s.restoreUncertain=true;return failure(503,'Результат восстановления неизвестен. Удалите контейнер и создайте новую базу; не продолжайте работу в этой сессии.',{restoreUncertain:true})}s.sql=createSql({port:s.port,password:s.password});return failure(503,'Восстановление не запущено.')}s.sql=createSql({port:s.port,password:s.password});return result(200,{ok:true})}catch{s.restoreUncertain=true;return failure(503,'Результат восстановления неизвестен. Удалите контейнер и создайте новую базу.',{restoreUncertain:true})}finally{busy=false}
  },
  async stop(token){const invalid=verify(token);if(invalid)return invalid;if(busy||activeQueries)return failure(409,'Операция или SQL-запрос выполняется.');busy=true;try{current.sql?.close();return await remove(current)?result(200,{ok:true}):failure(503,'Не удалось подтвердить удаление контейнера. Проверьте Docker Desktop, затем повторите попытку.',{cleanupPending:true})}finally{busy=false}},
  async close(){closed=true;if(!closing)closing=(async()=>{while(busy||activeQueries)await delay(50);if(current){current.sql?.close();if(!await remove(current))console.error('Не удалось удалить контейнер PostgreSQL лаборатории. Проверьте Docker Desktop.')}release();journal?.close()})();return closing}
 };
}
