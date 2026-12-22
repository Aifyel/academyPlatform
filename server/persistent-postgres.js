import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,lstatSync,readSync,fstatSync,openSync,writeFileSync,fsyncSync,closeSync,linkSync,renameSync,unlinkSync,constants} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {command} from './runner.js';
import {createDockerSql} from './docker-postgres-sql.js';
import {transferCommand,MAX_POSTGRES_ARCHIVE_BYTES,isPostgresArchive} from './docker-postgres-transfer.js';
import {createPersistentRestoreJournal} from './persistent-restore-journal.js';
import {createPersistentStopJournal} from './persistent-stop-journal.js';

const IMAGE='postgres:17',LABEL='academy.persistent-postgres';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const endpointOK=v=>typeof v==='string'&&(/^(?:unix:\/\/\/)[^\s?#]+$/i.test(v)||/^npipe:\/\/\/\/\.\/pipe\/[a-z0-9_.-]+$/i.test(v));
const ok=body=>({status:200,body:{ok:true,...body}}),fail=(status,error,extra={})=>({status,body:{ok:false,error,...(status===410?{sessionEnded:true}:{}),...extra}});
function env(){const result={...process.env};for(const k of Object.keys(result))if(['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].includes(k.toUpperCase()))delete result[k];return result}
function valid(r){return !!r&&r.version===1&&UUID.test(r.id||'')&&UUID.test(r.token||'')&&/^[0-9a-f]{48}$/.test(r.password||'')&&endpointOK(r.endpoint)}
export function createPersistentPostgres({directory,runCommand=command,runTransfer=transferCommand,createSql=createDockerSql,readyTimeout=90000,delay=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 let active=null,lease=null,busy=false,closed=false,closing,activeQueries=0;
 const good=r=>r.code===0&&!r.failed&&!r.timedOut&&!r.truncated;
 const docker=(host,args,opts={})=>runCommand('docker',['--host',host,...args],{timeout:5000,maxOutput:50000,...opts,env:env()});
 const names=r=>({volume:'academy-pgdata-'+r.id,container:'academy-persistent-pg-'+r.id});
 const restoreJournal=directory?createPersistentRestoreJournal(directory):null;
 const stopJournal=directory?createPersistentStopJournal(directory):null;
 function recovery(r){try{if(!r){try{lstatSync(join(directory,'restore-intent.json'));return {corrupt:true}}catch(e){if(e.code==='ENOENT')return null;throw e}}return restoreJournal.read(r.id)}catch{return {corrupt:true}}}
 function stopRecovery(r){try{if(!r){try{lstatSync(join(directory,'stop-intent.json'));return {corrupt:true}}catch(e){if(e.code==='ENOENT')return null;throw e}}return stopJournal.read(r.id)}catch{return {corrupt:true}}}
 function ensureDir(){if(!directory)throw Error('Хранилище постоянной базы недоступно.');mkdirSync(directory,{recursive:true,mode:0o700});const s=lstatSync(directory);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Каталог постоянной базы недоступен или является ссылкой.')}
 function read(){ensureDir();const file=join(directory,'database.json');try{const stat=lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)throw Error('Повреждено описание постоянной базы.');const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));let content;try{const info=fstatSync(fd);if(!info.isFile()||info.size!==stat.size||info.ino!==stat.ino||info.dev!==stat.dev)throw Error('changed');const buffer=Buffer.alloc(info.size+1);let length=0;while(length<buffer.length){const n=readSync(fd,buffer,length,buffer.length-length,length);if(!n)break;length+=n}if(length!==info.size||fstatSync(fd).size!==info.size)throw Error('changed');content=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,length))}finally{closeSync(fd)}const r=JSON.parse(content);if(!valid(r))throw Error('Повреждено описание постоянной базы.');return r}catch(e){if(e.code==='ENOENT')return null;throw Error('Описание постоянной базы повреждено или недоступно. Данные не изменены.')}}
 function write(r){const tmp=join(directory,'.'+randomUUID()+'.part'),target=join(directory,'database.json');let fd;try{fd=openSync(tmp,'wx',0o600);writeFileSync(fd,JSON.stringify(r),'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;linkSync(tmp,target);unlinkSync(tmp)}catch(e){if(fd!==undefined)try{closeSync(fd)}catch{}try{unlinkSync(tmp)}catch{}throw e}}
 function rewriteRecord(r){const tmp=join(directory,'.'+randomUUID()+'.part'),target=join(directory,'database.json');let fd;try{fd=openSync(tmp,'wx',0o600);writeFileSync(fd,JSON.stringify(r),'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(tmp,target)}catch(e){if(fd!==undefined)try{closeSync(fd)}catch{}try{unlinkSync(tmp)}catch{}throw e}}
 // The stored endpoint is only a way to reach the daemon: Docker Desktop can
 // rename its pipe or the user can switch context. Rebind to the currently
 // valid local endpoint and persist it; attach() still verifies volume and
 // container ownership by id/labels before starting anything.
 async function resolveEndpoint(r){const host=await currentEndpoint();if(!host)return null;if(host!==r.endpoint){const updated={...r,endpoint:host};rewriteRecord(updated);r.endpoint=host}return host}
 function hasDeletionMarker(){try{lstatSync(join(directory,'delete-intent.json'));return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
 function deletionIntent(r){
  const file=join(directory,'delete-intent.json');try{const stat=lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>256)throw Error('invalid');const data=JSON.parse(readFileSyncSafe(file,stat));if(data.id!==r.id||data.token!==r.token)throw Error('invalid');return true}catch(e){if(e.code==='ENOENT')return false;throw Error('Повреждена отметка удаления. Данные не изменены.')}
 }
 function readFileSyncSafe(file,stat){const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));try{const info=fstatSync(fd);if(!info.isFile()||info.ino!==stat.ino||info.dev!==stat.dev||info.size!==stat.size)throw Error('changed');const buf=Buffer.alloc(info.size+1);let n=0;while(n<buf.length){const got=readSync(fd,buf,n,buf.length-n,n);if(!got)break;n+=got}if(n!==info.size)throw Error('changed');return new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n))}finally{closeSync(fd)}}
 function markDeletion(r){const fd=openSync(join(directory,'delete-intent.json'),'wx',0o600);try{writeFileSync(fd,JSON.stringify({id:r.id,token:r.token}),'utf8');fsyncSync(fd)}finally{closeSync(fd)}}
 function acquire(){ensureDir();if(lease)return true;let db;try{const file=join(directory,'lease.sqlite');try{if(lstatSync(file).isSymbolicLink())throw Error('symlink')}catch(e){if(e.code!=='ENOENT')throw e}db=new DatabaseSync(file);db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');lease=db;return true}catch{try{db?.close()}catch{}return false}}
 function release(){if(lease){try{lease.exec('ROLLBACK')}catch{}try{lease.close()}catch{}lease=null}}
 async function currentEndpoint(){if(process.env.DOCKER_HOST&&process.env.DOCKER_CONTEXT)return null;let host=process.env.DOCKER_HOST;if(!host){const r=await runCommand('docker',['context','inspect','--format','{{(index .Endpoints "docker").Host}}'],{timeout:5000,maxOutput:2000});if(!good(r))return null;host=r.output.trim()}if(!endpointOK(host))return null;const info=await docker(host,['info','--format','{{.ServerVersion}}']);return good(info)?host:null}
 async function inspectVolume(r){const name=names(r).volume;const inspect=await docker(r.endpoint,['volume','inspect',name]);if(good(inspect)){try{const v=JSON.parse(inspect.output);if(!Array.isArray(v)||v.length!==1||v[0].Name!==name||v[0].Labels?.[LABEL]!==r.id)return 'foreign';return 'owned'}catch{return 'unknown'}}const list=await docker(r.endpoint,['volume','ls','--filter',`name=^${name}$`,'--format','{{.Name}}']);if(!good(list))return 'unknown';return String(list.output||'').trim()?'unknown':'missing'}
 async function inspectContainer(r,knownId){
  const name=names(r).container,target=knownId||name;
  if(knownId&&!/^[a-f0-9]{64}$/.test(knownId))return {state:'unknown'};
  const inspection=await docker(r.endpoint,['inspect',target]);
  if(good(inspection)){
   try{
    const v=JSON.parse(inspection.output),c=v[0],bindings=c.HostConfig?.PortBindings?.['5432/tcp'];
    if(!Array.isArray(v)||v.length!==1||typeof c.Id!=='string'||!/^[a-f0-9]{64}$/.test(c.Id)||(knownId&&c.Id!==knownId)||typeof c.Name!=='string'||!c.Name.startsWith('/')||(!knownId&&c.Name.slice(1)!==name)||c.Config?.Labels?.[LABEL]!==r.id||c.Config?.Image!==IMAGE||!Array.isArray(c.Mounts)||!c.Mounts.some(m=>m.Type==='volume'&&m.Name===names(r).volume&&m.Destination==='/var/lib/postgresql/data')||!Array.isArray(bindings)||!bindings.length||bindings.some(b=>b.HostIp!=='127.0.0.1')||typeof c.State?.Running!=='boolean')return {state:'foreign'};
    return {state:c.State.Running?'running':'stopped',containerId:c.Id};
   }catch{return {state:'unknown'}}
  }
  const args=knownId?['ps','-a','--no-trunc','--filter',`id=${knownId}`,'--format','{{.ID}}']:['ps','-a','--filter',`name=^/${name}$`,'--format','{{.Names}}'];
  const list=await docker(r.endpoint,args);if(!good(list))return {state:'unknown'};
  return {state:String(list.output||'').trim()?'unknown':'missing'};
 }
 async function attach(r,signal,{allowCreate=false}={}){
  const v=await inspectVolume(r);if(v!=='owned')return fail(409,v==='missing'?'Том с данными не найден. Новый пустой том автоматически создан не будет.':'Не удалось подтвердить принадлежность тома. Данные не изменены.');
  const n=names(r),c=await inspectContainer(r);if(c.state==='foreign'||c.state==='unknown')return fail(409,'Не удалось подтвердить принадлежность контейнера. Данные не изменены.');
  if(signal?.aborted)return fail(400,'Запуск отменён. Том сохранён.');
  let containerId=c.containerId;
  if(c.state==='missing'){
   if(!allowCreate)return fail(409,'Контейнер по прежнему имени не найден. Проверьте Docker Desktop: он мог быть переименован или ещё запускаться. Новый контейнер не создан.',{containerMissing:true});
   const args=['run','-d','--name',n.container,'--label',`${LABEL}=${r.id}`,'--pull=never','--restart=no','--memory=512m','--memory-swap=512m','--cpus=1','--pids-limit=128','--publish','127.0.0.1::5432','--mount',`type=volume,source=${n.volume},target=/var/lib/postgresql/data`,'--env','POSTGRES_USER=academy','--env','POSTGRES_DB=academy','--env',`POSTGRES_PASSWORD=${r.password}`,IMAGE];
   const run=await docker(r.endpoint,args,{timeout:30000,maxOutput:2000});if(!good(run))return fail(503,'Контейнер не подтверждён. Том сохранён; проверьте состояние и повторите подключение.');
   containerId=String(run.output||'').trim();if(!/^[a-f0-9]{64}$/.test(containerId))return fail(503,'Docker не вернул полный ID контейнера. Том сохранён; проверьте Docker Desktop вручную.');
  }else if(c.state==='stopped'){const start=await docker(r.endpoint,['start',containerId],{timeout:30000});if(!good(start))return fail(503,'Запуск контейнера не подтверждён. Том сохранён.')}
  const verified=await inspectContainer(r,containerId);if(verified.state!=='running')return fail(503,'Контейнер запущен не подтверждённо или не соответствует конфигурации. Том сохранён.');
  const deadline=Date.now()+readyTimeout;while(Date.now()<deadline&&!signal?.aborted){const ready=await docker(r.endpoint,['exec',containerId,'pg_isready','-U','academy','-d','academy']);if(good(ready)){const port=await docker(r.endpoint,['port',containerId,'5432/tcp']);const match=/^127\.0\.0\.1:(\d{1,5})\s*$/.exec(port.output||'');if(good(port)&&match&&Number(match[1])>0&&Number(match[1])<=65535){const number=Number(match[1]);active={...r,containerId,port:number,database:'academy',sql:createSql({port:number,password:r.password,database:'academy'})};return ok({session:r.token,host:'127.0.0.1',port:number,user:'academy',database:'academy',password:r.password})}}await delay(500)}return fail(503,'PostgreSQL не готов или подключение отменено. Том сохранён; контейнер может остаться запущенным.')
 }
 function quarantineActive(r){
  // The known session no longer matches Docker. Preserve an intent even when
  // no stop was sent: re-creating by name could mount the same volume twice.
  r.cleanupPending=true;r.stopUncertain=true;
  try{if(!r.stopOperation){const operation=randomUUID().replaceAll('-','');stopJournal.mark(r.id,operation);r.stopOperation=operation}}catch{}
  try{r.sql.close()}catch{}
  return fail(503,'Состояние контейнера, тома или порта не подтверждено. Проверьте Docker Desktop и повторите остановку.',{cleanupPending:true});
 }
 async function checkActive(token){
  if(!active||token!==active.token)return fail(410,'Подключение отсутствует. Подключите базу снова.');
  if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');
  if(active.cleanupPending)return ok({session:active.token,cleanupPending:true});
  busy=true;const r=active;
  try{
   const v=await inspectVolume(r),c=await inspectContainer(r,r.containerId);
   if(v!=='owned'||c.state!=='running')return quarantineActive(r);
   const port=await docker(r.endpoint,['port',r.containerId,'5432/tcp']);
   const match=/^127\.0\.0\.1:(\d{1,5})\s*$/.exec(port.output||'');
   if(!good(port)||!match||Number(match[1])!==r.port)return quarantineActive(r);
   return ok({session:r.token,host:'127.0.0.1',port:r.port,user:'academy',database:r.database,password:r.password});
  }catch{return quarantineActive(r)}finally{busy=false}
 }
 async function stopActive(){
  if(!active)return true;const r=active;r.cleanupPending=true;
  try{
   r.sql.close();
   if(!r.stopOperation){
    const operation=randomUUID().replaceAll('-','');stopJournal.mark(r.id,operation);r.stopOperation=operation;
   }
   if(stopJournal.read(r.id)?.operation!==r.stopOperation){r.stopUncertain=true;return false}
   if(!/^[a-f0-9]{64}$/.test(r.containerId||'')){r.stopUncertain=true;return false}
   const inspected=await inspectContainer(r,r.containerId);
   if(inspected.state!=='stopped'&&inspected.state!=='missing'){
    if(inspected.state!=='running'){r.stopUncertain=true;return false}
    const stopped=await docker(r.endpoint,['stop','--time','5',r.containerId],{timeout:20000});
    if(!good(stopped)||(await inspectContainer(r,r.containerId)).state!=='stopped'){r.stopUncertain=true;return false}
   }
   // A prior uncertain attempt could still be running in the daemon, even after
   // a later retry succeeds. Keep its intent until explicit manual review.
   if(!r.stopUncertain)stopJournal.clear(r.id,r.stopOperation);
   active=null;return true;
  }catch{r.stopUncertain=true;return false}
 }
 const cleanupFailure=()=>fail(409,'Остановка не подтверждена. Проверьте Docker Desktop и повторите остановку.',{cleanupPending:true});
 return {
  async status(){try{const record=read();if(!record&&hasDeletionMarker())return fail(503,'Обнаружена незавершённая отметка удаления без регистрации. Проверьте Docker и файлы вручную.');return ok({exists:!!record,connected:!!active,cleanupPending:!!active?.cleanupPending,busy,deleting:record?deletionIntent(record):false,restoreRecovery:recovery(record),stopRecovery:stopRecovery(record)})}catch(e){return fail(503,e.message)}},
  async start(confirmed,{signal}={}){if(confirmed!==true)return fail(400,'Подтвердите создание постоянной базы.');if(closed||busy||active)return fail(409,'Операция уже выполняется.');if(signal?.aborted)return fail(400,'Операция отменена.');if(!acquire())return fail(409,'Постоянная база занята другим экземпляром приложения.');busy=true;let keep=false;try{if(read())return fail(409,'Постоянная база уже зарегистрирована. Используйте подключение.');if(hasDeletionMarker())return fail(409,'Обнаружена незавершённая отметка удаления. Создание заблокировано.');if(stopRecovery(null))return fail(409,'Обнаружена отметка остановки без регистрации. Проверьте Docker и файлы вручную.');try{lstatSync(join(directory,'restore-intent.json'));return fail(409,'Обнаружена отметка восстановления без регистрации. Проверьте данные вручную.')}catch(e){if(e.code!=='ENOENT')throw e}const host=await currentEndpoint();if(!host)return fail(503,'Локальный Docker недоступен.');const image=await docker(host,['image','inspect',IMAGE]);if(!good(image))return fail(503,'Образ postgres:17 не найден. Загрузите его в разделе временной лаборатории после подтверждения.');const existing=await docker(host,['volume','ls','--filter',`label=${LABEL}`,'--format','{{.Name}}']);if(!good(existing))return fail(503,'Не удалось проверить существующие тома. Создание отменено.');if(existing.output.trim())return fail(409,'Найдены существующие тома академии без этого описания. Создание отменено; проверьте Docker Desktop и резервные копии.');if(signal?.aborted)return fail(400,'Операция отменена.');const r={version:1,id:randomUUID(),token:randomUUID(),password:randomBytes(24).toString('hex'),endpoint:host};const volume=await docker(host,['volume','create','--label',`${LABEL}=${r.id}`,names(r).volume],{timeout:30000});if(!good(volume)||await inspectVolume(r)!=='owned')return fail(503,'Создание тома не подтверждено. Проверьте Docker Desktop: мог остаться том с меткой academy.persistent-postgres.');try{write(r)}catch{return fail(503,'Не удалось сохранить описание базы. Том мог остаться в Docker; автоматическое удаление не выполнялось.')};const result=await attach(r,signal,{allowCreate:true});keep=!!active;return result}catch{return fail(503,'Не удалось создать постоянную базу. Данные автоматически не удалялись.')}finally{busy=false;if(!keep)release()}},
  async resume({signal,confirmedCreate=false}={}){if(active&&!closed&&!busy)return checkActive(active.token);if(closed||busy)return fail(409,'Операция уже выполняется.');if(!acquire())return fail(409,'Постоянная база занята другим экземпляром приложения.');busy=true;let keep=false;try{const r=read();if(!r)return fail(404,'Постоянная база ещё не создана.');if(stopRecovery(r))return fail(409,'Остановка не подтверждена. Проверьте Docker и отметку остановки перед подключением.');if(deletionIntent(r))return fail(409,'Удаление базы не завершено. Повторите удаление; подключение заблокировано.');const host=await resolveEndpoint(r);if(!host)return fail(503,'Локальный Docker endpoint недоступен. Данные не изменены.');const result=await attach(r,signal,{allowCreate:confirmedCreate===true});keep=!!active;return result}catch{return fail(503,'Не удалось подключить постоянную базу. Данные не изменены.')}finally{busy=false;if(!keep)release()}},
  async session(token){return checkActive(token)},
  async query(token,slot,query,{signal}={}){if(!active||token!==active.token)return fail(410,'Подключение отсутствует. Подключите базу снова.');if(active.cleanupPending)return cleanupFailure();if(busy||closed)return fail(409,'База занята.');activeQueries++;try{return await active.sql.run(slot,query,{signal})}finally{activeQueries--}},
  async reset(token,slot){if(!active||token!==active.token)return fail(410,'Подключение отсутствует. Подключите базу снова.');if(active.cleanupPending)return cleanupFailure();if(busy||closed)return fail(409,'База занята.');return active.sql.reset(slot)},
  async archive(token,{signal}={}){if(!active||token!==active.token)return fail(410,'Подключение отсутствует. Подключите базу снова.');if(active.cleanupPending)return cleanupFailure();if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');if(signal?.aborted)return fail(400,'Экспорт отменён.');busy=true;const r=active;try{const args=['--host',r.endpoint,'exec','--env',`PGPASSWORD=${r.password}`,r.containerId,'pg_dump','--host=127.0.0.1','--username=academy',`--dbname=${r.database}`,'--format=custom','--no-owner','--no-acl'];const out=await runTransfer('docker',args,{signal,env:env(),maxOutput:MAX_POSTGRES_ARCHIVE_BYTES});if(out.code!==0||out.failed||out.aborted||out.timedOut||out.truncated||!isPostgresArchive(out.output))return fail(503,out.truncated?'Архив превышает 16 МиБ.':'Экспорт не завершён.');return {status:200,archive:out.output}}catch{return fail(503,'Не удалось экспортировать базу.')}finally{busy=false}},
  async databases(token){
   if(!active||token!==active.token)return fail(410,'Подключение отсутствует.');if(active.cleanupPending)return cleanupFailure();if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');busy=true;try{const r=active;const out=await docker(r.endpoint,['exec','--env',`PGPASSWORD=${r.password}`,r.containerId,'psql','--host=127.0.0.1','--username=academy','--dbname=postgres','--no-psqlrc','--tuples-only','--no-align','--command',"SELECT datname FROM pg_database WHERE datname ~ '^academy_(restored|pending)_[0-9a-f]{32}$' ORDER BY datname LIMIT 1001"],{timeout:15000,maxOutput:60000});if(!good(out))return fail(503,'Не удалось получить список восстановленных баз.');const entries=out.output.split(/\r?\n/).filter(Boolean);if(entries.length>1000||entries.some(n=>!/^academy_(?:restored|pending)_[0-9a-f]{32}$/.test(n)))return fail(503,'Некорректный или слишком большой список баз.');return ok({current:r.database,databases:['academy',...entries.filter(n=>n.startsWith('academy_restored_'))],pending:entries.filter(n=>n.startsWith('academy_pending_')),restoreRecovery:recovery(r)})}catch{return fail(503,'Не удалось получить список восстановленных баз.')}finally{busy=false}
  },
  async selectDatabase(token,database){
   if(!active||token!==active.token)return fail(410,'Подключение отсутствует.');if(active.cleanupPending)return cleanupFailure();if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');if(database!=='academy'&&!/^academy_restored_[0-9a-f]{32}$/.test(database||''))return fail(400,'Недопустимое имя базы.');
   busy=true;try{const r=active;const out=await docker(r.endpoint,['exec','--env',`PGPASSWORD=${r.password}`,r.containerId,'psql','--host=127.0.0.1','--username=academy','--dbname=postgres','--no-psqlrc','--tuples-only','--no-align','--command',`SELECT datname FROM pg_database WHERE datname = '${database}'`],{timeout:15000,maxOutput:2000});if(!good(out)||out.output.trim()!==database)return fail(409,'База не найдена или не подтверждена.');const sql=createSql({port:r.port,password:r.password,database});r.sql.close();r.sql=sql;r.database=database;return ok({database})}catch{return fail(503,'Не удалось переключить базу.')}finally{busy=false}
  },
  async deleteRestoredDatabase(token,database,confirmed){
   if(!active||token!==active.token)return fail(410,'Подключение отсутствует.');if(active.cleanupPending)return cleanupFailure();
   if(confirmed!==true||typeof database!=='string'||!/^academy_(?:restored|pending)_[0-9a-f]{32}$/.test(database))return fail(400,'Подтвердите удаление разрешённой базы восстановления.');
   if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');
   if(database===active.database)return fail(409,'Нельзя удалить текущую базу. Сначала переключитесь на другую.');
   busy=true;const r=active;let dispatched=false;
   try{
    if(recovery(r))return fail(409,'Сначала проверьте и подтвердите результат восстановления.');
    const volume=await inspectVolume(r),container=await inspectContainer(r,r.containerId);
    if(volume!=='owned'||container.state!=='running')return quarantineActive(r);
    // The strict name pattern is not proof of origin. No FORCE or automatic retry.
    dispatched=true;
    const out=await docker(r.endpoint,['exec','--env',`PGPASSWORD=${r.password}`,r.containerId,'psql','--host=127.0.0.1','--username=academy','--dbname=postgres','--no-psqlrc','--set','ON_ERROR_STOP=1','--command',`DROP DATABASE ${database}`],{timeout:30000,maxOutput:4000});
    if(!good(out))return fail(503,'Удаление не подтверждено: база может быть занята или уже удалена. Обновите список и проверьте PostgreSQL перед повтором.');
    return ok({database});
   }catch{return fail(503,dispatched?'Результат удаления неизвестен. Обновите список и проверьте PostgreSQL перед повтором.':'Не удалось проверить PostgreSQL. Удаление не начато.')}
   finally{busy=false}
  },
  async restore(token,archive,confirmed,{signal}={}){
   if(!active||token!==active.token)return fail(410,'Подключение отсутствует.');if(active.cleanupPending)return cleanupFailure();if(confirmed!==true||!isPostgresArchive(archive)||archive.length>MAX_POSTGRES_ARCHIVE_BYTES)return fail(400,'Подтвердите восстановление доверенного архива PostgreSQL custom до 16 МиБ.');if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');if(signal?.aborted)return fail(400,'Восстановление отменено.');
   busy=true;const r=active,id=randomUUID().replaceAll('-',''),pending='academy_pending_'+id,restored='academy_restored_'+id;
   try{if(recovery(r))return fail(409,'Предыдущее восстановление не подтверждено. Проверьте состояние и снимите отметку после ручной проверки.');restoreJournal.mark(r.id,id);const psql=sql=>docker(r.endpoint,['exec','--env',`PGPASSWORD=${r.password}`,r.containerId,'psql','--host=127.0.0.1','--username=academy','--dbname=postgres','--no-psqlrc','--set','ON_ERROR_STOP=1','--command',sql],{timeout:30000,maxOutput:4000});
    const created=await psql(`CREATE DATABASE ${pending} TEMPLATE template0`);if(!good(created)||signal?.aborted)return fail(503,`Создание новой базы не подтверждено. Исходная база не заменена. Проверьте Docker и базу ${pending}.`);
    const args=['--host',r.endpoint,'exec','-i','--env',`PGPASSWORD=${r.password}`,r.containerId,'pg_restore','--host=127.0.0.1','--username=academy',`--dbname=${pending}`,'--exit-on-error','--single-transaction','--no-owner','--no-acl'];const result=await runTransfer('docker',args,{input:archive,signal,env:env(),maxOutput:65536});
    if(result.code!==0||result.failed||result.aborted||result.timedOut||result.truncated||signal?.aborted)return fail(503,`Восстановление не подтверждено. Исходная база не заменена. Незавершённая база ${pending} сохранена для проверки; процесс в контейнере может ещё работать.`);
    const renamed=await psql(`ALTER DATABASE ${pending} RENAME TO ${restored}`);if(!good(renamed))return fail(503,`Публикация восстановления не подтверждена. Исходная база не заменена. Обновите список и проверьте ${pending} и ${restored}.`);
    // Keep the intent even on success: the response can be lost before the user sees it.
    return ok({database:restored});
   }catch{return fail(503,`Результат восстановления неизвестен. Исходная база не заменена; проверьте ${pending} и ${restored}.`)}finally{busy=false}
  },
  async acknowledgeRestore(token,confirmed,expectedOperation){
   if(!active||token!==active.token)return fail(410,'Подключение отсутствует.');if(active.cleanupPending)return cleanupFailure();if(confirmed!==true||!(expectedOperation===null||typeof expectedOperation==='string'&&/^[0-9a-f]{32}$/.test(expectedOperation)))return fail(400,'Подтвердите ручную проверку восстановления.');if(busy||closed||activeQueries)return fail(409,'База занята. Дождитесь завершения SQL-запросов.');
   busy=true;try{restoreJournal.clear(active.id,expectedOperation);return ok({})}catch{return fail(409,'Отметка восстановления повреждена или изменилась. Обновите состояние и проверьте вручную.')}finally{busy=false}
  },
  async acknowledgeStop(confirmed,expectedOperation){
   if(confirmed!==true||typeof expectedOperation!=='string'||!/^[0-9a-f]{32}$/.test(expectedOperation))return fail(400,'Подтвердите ручную проверку конкретной остановки.');
   if(closed||busy||active)return fail(409,'Остановите активную сессию и дождитесь завершения операций.');
   if(!acquire())return fail(409,'Постоянная база занята другим экземпляром приложения.');
   busy=true;try{const r=read();if(!r)return fail(409,'Регистрация базы отсутствует. Проверьте файлы вручную.');stopJournal.clear(r.id,expectedOperation);return ok({})}catch{return fail(409,'Отметка остановки повреждена или изменилась. Проверьте файлы и Docker вручную.')}finally{release();busy=false}
  },
  async deleteDatabase(confirmed){
   if(confirmed!==true)return fail(400,'Подтвердите безвозвратное удаление постоянной базы.');if(closed||busy||active)return fail(409,'Остановите подключение к базе перед удалением.');if(!acquire())return fail(409,'Постоянная база занята другим экземпляром приложения.');busy=true;
   try{const r=read();if(!r)return fail(404,'База не зарегистрирована.');if(stopRecovery(r))return fail(409,'Сначала проверьте и подтвердите состояние остановки.');if(recovery(r))return fail(409,'Обнаружено незавершённое восстановление. Перед удалением проверьте состояние и снимите отметку.');const host=await resolveEndpoint(r);if(!host)return fail(503,'Локальный Docker endpoint недоступен. Данные не изменены.');let intent=deletionIntent(r);let v=await inspectVolume(r),c=await inspectContainer(r);
    if(!['owned','missing'].includes(v)||!['stopped','missing'].includes(c.state))return fail(409,'Том или контейнер недоступен, чужой или запущен. Удаление отменено.');
    if(!intent&&v!=='owned')return fail(409,'Том не найден. Регистрация сохранена для восстановления.');
    if(!intent){markDeletion(r);intent=true}
    if(c.state==='stopped'){await docker(host,['rm',c.containerId],{timeout:30000});c=await inspectContainer(r,c.containerId);if(c.state!=='missing')return fail(503,'Удаление контейнера не подтверждено. Повторите удаление; подключение заблокировано.');const currentName=await inspectContainer(r);if(currentName.state!=='missing')return fail(503,'Имя контейнера занято или его состояние неизвестно. Проверьте Docker вручную; том сохранён.')}
    v=await inspectVolume(r);if(v==='owned'){await docker(host,['volume','rm',names(r).volume],{timeout:30000});v=await inspectVolume(r)}
    if(v!=='missing')return fail(503,'Удаление тома не подтверждено. Повторите удаление; подключение заблокировано.');
    const current=read();if(!current||current.id!==r.id||current.token!==r.token||!deletionIntent(r))return fail(503,'Регистрация изменилась. Проверьте файлы и Docker вручную.');
    unlinkSync(join(directory,'database.json'));unlinkSync(join(directory,'delete-intent.json'));return ok({});
   }catch{return fail(503,'Удаление не завершено. Проверьте Docker и повторите операцию; данные могут быть частично удалены.')}finally{release();busy=false}
  },
  async stop(token){if(!active||token!==active.token)return fail(410,'Подключение отсутствует.');if(busy||closed||activeQueries)return fail(409,'Операция выполняется. Дождитесь завершения SQL-запросов.');busy=true;const r=active;try{if(!await stopActive())return fail(503,'Остановка не подтверждена. Том сохранён; проверьте Docker Desktop и повторите остановку.',{cleanupPending:true});return ok({stopRecovery:stopRecovery(r)})}finally{if(!active)release();busy=false}},
  async close(){closed=true;if(!closing)closing=(async()=>{while(busy||activeQueries)await delay(50);if(active?.cleanupPending||!await stopActive())console.error('Остановка постоянной PostgreSQL не подтверждена. Проверьте Docker Desktop.');release()})();return closing}
 };
}
