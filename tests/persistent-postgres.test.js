import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPersistentPostgres} from '../server/persistent-postgres.js';
import {createApp} from '../server/app.js';
function fakeDocker(){let volume=null,container=null,image=true,failRunAfterCreate=false;const calls=[];const ok=(output='')=>({code:0,output}),bad=()=>({code:1,output:'error'});
 const run=async(program,args,options)=>{calls.push({args,options});if(args[0]==='context')return ok('unix:///var/run/docker.sock\n');const a=args.slice(2);if(a[0]==='info')return ok('1');if(a[0]==='image')return image?ok():bad();if(a[0]==='volume'&&a[1]==='create'){const name=a.at(-1),id=a[3].split('=')[1];volume={Name:name,Labels:{'academy.persistent-postgres':id}};return ok(name)}if(a[0]==='volume'&&a[1]==='inspect')return volume&&a[2]===volume.Name?ok(JSON.stringify([volume])):bad();if(a[0]==='volume'&&a[1]==='ls')return ok(volume?volume.Name+'\n':'');if(a[0]==='run'){const name=a[a.indexOf('--name')+1],id=a[a.indexOf('--label')+1].split('=')[1],mount=a[a.indexOf('--mount')+1],v=mount.match(/source=([^,]+)/)[1];container={Id:'a'.repeat(64),Name:'/'+name,Config:{Labels:{'academy.persistent-postgres':id},Image:'postgres:17'},HostConfig:{PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'25432'}]}},Mounts:[{Type:'volume',Name:v,Destination:'/var/lib/postgresql/data'}],State:{Running:true}};if(failRunAfterCreate){failRunAfterCreate=false;return bad()}return ok(container.Id)}if(a[0]==='inspect')return container&&(a[1]===container.Name.slice(1)||a[1]===container.Id)?ok(JSON.stringify([container])):bad();if(a[0]==='ps')return ok(container?(a.includes('--no-trunc')?container.Id:container.Name.slice(1))+'\n':'');if(a[0]==='start'){container.State.Running=true;return ok()}if(a[0]==='stop'){container.State.Running=false;return ok()}if(a[0]==='rm'){container=null;return ok()}if(a[0]==='volume'&&a[1]==='rm'){volume=null;return ok()}if(a[0]==='exec')return ok('ready');if(a[0]==='port')return ok('127.0.0.1:25432\n');throw Error('unexpected '+a)};
 return {run,calls,getVolume:()=>volume,getContainer:()=>container,dropContainer:()=>container=null,dropVolume:()=>volume=null,foreignVolume:()=>{volume.Labels['academy.persistent-postgres']='foreign'},foreignContainer:()=>{container.HostConfig.PortBindings['5432/tcp'][0].HostIp='0.0.0.0'},failNextRun:()=>{failRunAfterCreate=true},setImage:v=>{image=v}}}
function fixture(fake){const dir=mkdtempSync(join(tmpdir(),'academy-persistent-'));const config={directory:dir,runCommand:fake.run,createSql:()=>({run:async()=>({status:200,body:{ok:true}}),reset:()=>({status:200,body:{ok:true}}),close(){}}),runTransfer:async()=>({code:0,output:Buffer.from('PGDMPdata')})};return {dir,config,cleanup:()=>rmSync(dir,{recursive:true,force:true})}}
const withoutEnv=async fn=>{const host=process.env.DOCKER_HOST,context=process.env.DOCKER_CONTEXT;delete process.env.DOCKER_HOST;delete process.env.DOCKER_CONTEXT;try{return await fn()}finally{if(host!==undefined)process.env.DOCKER_HOST=host;if(context!==undefined)process.env.DOCKER_CONTEXT=context}};

test('persistent volume survives stop and application restart without being recreated',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake);let a=createPersistentPostgres(f.config),b;try{assert.equal((await a.status()).body.exists,false);assert.equal((await a.start(false)).status,400);const start=await a.start(true);assert.equal(start.status,200);assert.equal(start.body.port,25432);const r=JSON.parse(readFileSync(join(f.dir,'database.json'),'utf8'));assert.equal(r.password.length,48);assert.equal((await a.status()).body.password,undefined);assert.ok(fake.calls.some(x=>x.args.includes('--pull=never')));assert.ok(fake.calls.some(x=>x.args.includes(`type=volume,source=academy-pgdata-${r.id},target=/var/lib/postgresql/data`)));assert.equal((await a.archive(start.body.session)).archive.toString(),'PGDMPdata');assert.equal((await a.stop(start.body.session)).status,200);assert.ok(fake.getVolume());assert.equal(fake.getContainer().State.Running,false);await a.close();b=createPersistentPostgres(f.config);assert.equal((await b.status()).body.exists,true);const resumed=await b.resume();assert.equal(resumed.status,200);assert.equal(resumed.body.session,start.body.session);assert.equal(fake.calls.filter(x=>x.args.includes('create')&&x.args.includes('volume')).length,1);assert.equal((await b.stop(resumed.body.session)).status,200)}finally{await a.close();await b?.close();f.cleanup()}}));

test('resume rebinds a changed Docker endpoint instead of failing forever',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake);const a=createPersistentPostgres(f.config);let b;
 try{
  const started=await a.start(true);assert.equal(started.status,200);await a.stop(started.body.session);await a.close();
  const original=JSON.parse(readFileSync(join(f.dir,'database.json'),'utf8'));assert.equal(original.endpoint,'unix:///var/run/docker.sock');
  b=createPersistentPostgres({...f.config,runCommand:async(p2,args,o)=>args[0]==='context'?{code:0,output:'unix:///other/docker.sock\n'}:fake.run(p2,args,o)});
  const resumed=await b.resume();assert.equal(resumed.status,200);
  const updated=JSON.parse(readFileSync(join(f.dir,'database.json'),'utf8'));
  assert.equal(updated.endpoint,'unix:///other/docker.sock');assert.equal(updated.id,original.id);assert.equal(updated.token,original.token);assert.equal(updated.password,original.password);
  await b.stop(resumed.body.session);
 }finally{await a.close().catch(()=>{});if(b)await b.close().catch(()=>{});f.cleanup()}
}));

test('missing volume or foreign resources fail closed without replacement or deletion',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const started=await lab.start(true);await lab.stop(started.body.session);fake.dropVolume();const resumed=await lab.resume();assert.equal(resumed.status,409);assert.match(resumed.body.error,/не найден/);assert.equal(fake.calls.filter(x=>x.args.includes('create')&&x.args.includes('volume')).length,1);assert.ok(!fake.calls.some(x=>x.args.includes('rm')));assert.equal((await lab.status()).body.exists,true)}finally{await lab.close();f.cleanup()}}));

test('foreign volume or container is never adopted',()=>withoutEnv(async()=>{for(const kind of ['volume','container']){const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);await lab.stop(s.body.session);if(kind==='volume')fake.foreignVolume();else fake.foreignContainer();const result=await lab.resume();assert.equal(result.status,409);assert.ok(!fake.calls.some(x=>x.args.includes('rm')))}finally{await lab.close();f.cleanup()}}}));

test('uncertain container startup is recoverable and never replaces volume',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{fake.failNextRun();assert.equal((await lab.start(true)).status,503);assert.equal((await lab.status()).body.exists,true);assert.ok(fake.getVolume());const resumed=await lab.resume();assert.equal(resumed.status,200);assert.equal(fake.calls.filter(x=>x.args.includes('run')).length,1);assert.equal((await lab.stop(resumed.body.session)).status,200)}finally{await lab.close();f.cleanup()}}));

test('independent app instances cannot own persistent connection simultaneously',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),a=createPersistentPostgres(f.config),b=createPersistentPostgres(f.config);try{const s=await a.start(true);assert.equal(s.status,200);assert.equal((await b.resume()).status,409);assert.equal((await a.stop(s.body.session)).status,200);const resumed=await b.resume();assert.equal(resumed.status,200);assert.equal((await b.stop(resumed.body.session)).status,200)}finally{await a.close();await b.close();f.cleanup()}}));

test('missing image and damaged metadata do not create or delete data',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{fake.setImage(false);assert.equal((await lab.start(true)).status,503);assert.equal(fake.getVolume(),null);fake.setImage(true);writeFileSync(join(f.dir,'database.json'),'corrupt');assert.equal((await lab.status()).status,503);assert.equal((await lab.start(true)).status,503);assert.equal(readFileSync(join(f.dir,'database.json'),'utf8'),'corrupt');assert.equal(fake.getVolume(),null)}finally{await lab.close();f.cleanup()}}));

test('persistent HTTP endpoints require local origin and reject dev proxy',async()=>{const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;try{for(const headers of [{origin:'http://evil.test'},{origin:base,'x-academy-development-proxy':'1'},{}]){const r=await fetch(base+'/api/persistent-postgres/start',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({confirmed:true})});assert.equal(r.status,403)}}finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}});

test('lost metadata cannot silently create a new empty volume over an orphan',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const first=await lab.start(true);assert.equal(first.status,200);await lab.stop(first.body.session);unlinkSync(join(f.dir,'database.json'));const second=await lab.start(true);assert.equal(second.status,409);assert.match(second.body.error,/существующие тома/);assert.equal(fake.calls.filter(x=>x.args.includes('create')&&x.args.includes('volume')).length,1);assert.ok(fake.getVolume())}finally{await lab.close();f.cleanup()}}));

test('lost response can reconnect to active database and stopped container is detected',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const created=await lab.start(true);const resumed=await lab.resume();assert.equal(resumed.status,200);assert.equal(resumed.body.session,created.body.session);fake.getContainer().State.Running=false;const status=await lab.session(created.body.session);assert.equal(status.status,503);assert.equal(status.body.cleanupPending,true);assert.equal((await lab.status()).body.exists,true);const stopped=await lab.stop(created.body.session);assert.equal(stopped.status,200);assert.equal((await lab.resume()).status,409);assert.equal((await lab.acknowledgeStop(true,stopped.body.stopRecovery.operation)).status,200);const recovered=await lab.resume();assert.equal(recovered.status,200);assert.equal((await lab.stop(recovered.body.session)).status,200)}finally{await lab.close();f.cleanup()}}));

test('normal shutdown stops container while preserving registered volume',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{assert.equal((await lab.start(true)).status,200);await lab.close();assert.equal(fake.getContainer().State.Running,false);assert.ok(fake.getVolume());const newer=createPersistentPostgres(f.config);try{assert.equal((await newer.resume()).status,200)}finally{await newer.close()}}finally{await lab.close();f.cleanup()}}));

test('lease excludes a separate Node process while database is in use',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const started=await lab.start(true);assert.equal(started.status,200);const {execFileSync}=await import('node:child_process');const url=new URL('../server/persistent-postgres.js',import.meta.url).href;const script=`import {createPersistentPostgres} from ${JSON.stringify(url)}; const lab=createPersistentPostgres({directory:process.env.TEST_DIR}); const result=await lab.resume();console.log(JSON.stringify(result));await lab.close();`;const out=execFileSync(process.execPath,['--input-type=module','-e',script],{env:{...process.env,TEST_DIR:f.dir},encoding:'utf8'});assert.equal(JSON.parse(out.trim()).status,409);assert.equal((await lab.stop(started.body.session)).status,200)}finally{await lab.close();f.cleanup()}}));

test('persistent metadata is private on POSIX and binary archive is returned',async t=>{if(process.platform==='win32'){t.skip('Windows ACLs are not POSIX permissions');return}await withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const started=await lab.start(true);const {statSync}=await import('node:fs');assert.equal(statSync(join(f.dir,'database.json')).mode&0o777,0o600);const out=await lab.archive(started.body.session);assert.equal(out.status,200);assert.equal(out.archive.toString(),'PGDMPdata');assert.ok(!out.archive.includes(Buffer.from(started.body.password)));await lab.stop(started.body.session)}finally{await lab.close();f.cleanup()}})});

test('explicit deletion requires stopped owned resources and removes only registered objects',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);assert.equal((await lab.deleteDatabase(true)).status,409);assert.equal((await lab.deleteDatabase(false)).status,400);await lab.stop(s.body.session);assert.equal((await lab.deleteDatabase(true)).status,200);assert.equal(fake.getVolume(),null);assert.equal(fake.getContainer(),null);assert.equal((await lab.status()).body.exists,false);assert.equal((await lab.start(true)).status,200)}finally{await lab.close();f.cleanup()}}));
test('foreign or missing volume is never deleted or deregistered',()=>withoutEnv(async()=>{for(const action of ['foreignVolume','dropVolume']){const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);await lab.stop(s.body.session);fake[action]();assert.equal((await lab.deleteDatabase(true)).status,409);assert.equal((await lab.status()).body.exists,true);assert.ok(!fake.calls.some(x=>x.args.includes('rm')))}finally{await lab.close();f.cleanup()}}}));
test('restore creates a separate database and switching and dumping use its name',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake);const base=f.config.runCommand,calls=[];let restored;f.config.runCommand=async(program,args,options)=>{const a=args.slice(2);if(a[0]==='exec'&&a.includes('psql')){calls.push(a);const sql=a.at(-1);if(sql.startsWith('ALTER DATABASE'))restored=sql.split(' ').at(-1);if(sql.startsWith('SELECT datname'))return {code:0,output:sql.includes(' WHERE datname = ')?restored+'\n':restored+'\n'};return {code:0,output:''}}return base(program,args,options)};let transfer;f.config.runTransfer=async(cmd,args,opts)=>{transfer={args,opts};return opts.input?{code:0,output:Buffer.alloc(0)}:{code:0,output:Buffer.from('PGDMPdata')}};const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);assert.equal((await lab.restore(s.body.session,Buffer.from('PGDMPdata'),true)).status,200);assert.match(restored,/^academy_restored_[a-f0-9]{32}$/);assert.ok(transfer.args.some(x=>x.startsWith('--dbname=academy_pending_')));assert.ok(transfer.args.includes('--single-transaction'));assert.deepEqual((await lab.databases(s.body.session)).body.databases,['academy',restored]);assert.equal((await lab.selectDatabase(s.body.session,restored)).status,200);assert.equal((await lab.session(s.body.session)).body.database,restored);assert.equal((await lab.archive(s.body.session)).status,200);assert.ok(transfer.args.includes('--dbname='+restored));assert.equal((await lab.selectDatabase(s.body.session,"academy'; DROP DATABASE academy;--")).status,400);assert.equal((await lab.stop(s.body.session)).status,200)}finally{await lab.close();f.cleanup()}}));
test('unconfirmed restore never renames pending database or touches existing volume',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand,calls=[];f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')){calls.push(args.at(-1));return {code:0,output:''}}return base(p,args,o)};f.config.runTransfer=async()=>({started:true,code:null,timedOut:true});const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);const result=await lab.restore(s.body.session,Buffer.from('PGDMPdata'),true);assert.equal(result.status,503);assert.match(result.body.error,/academy_pending_/);assert.equal(calls.length,1);assert.match(calls[0],/^CREATE DATABASE academy_pending_/);assert.ok(fake.getVolume());assert.equal((await lab.session(s.body.session)).status,200)}finally{await lab.close();f.cleanup()}}));
test('interrupted volume removal keeps deletion marker, blocks resume, and permits retry',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let failOnce=true;f.config.runCommand=async(p,args,o)=>{const a=args.slice(2);if(a[0]==='volume'&&a[1]==='rm'&&failOnce){failOnce=false;return {code:1,output:'failure'}}return base(p,args,o)};const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);await lab.stop(s.body.session);assert.equal((await lab.deleteDatabase(true)).status,503);assert.equal((await lab.status()).body.deleting,true);assert.equal((await lab.resume()).status,409);assert.ok(fake.getVolume());assert.equal((await lab.deleteDatabase(true)).status,200);assert.equal((await lab.status()).body.exists,false)}finally{await lab.close();f.cleanup()}}));
test('persistent binary restore HTTP endpoint checks origin, confirmation and forwards bounded archive',async()=>{let received;const stub={restore:async(token,archive,confirmed)=>(received={token,archive,confirmed},{status:200,body:{ok:true}}),close:async()=>{}};const app=createApp(':memory:',{persistentPostgres:stub});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;try{const post=headers=>fetch(base+'/api/persistent-postgres/restore',{method:'POST',headers,body:Buffer.from('PGDMPdata')});assert.equal((await post({'content-type':'application/octet-stream'})).status,403);assert.equal((await post({origin:base,'content-type':'application/octet-stream'})).status,400);assert.equal((await post({origin:base,'content-type':'application/octet-stream','x-academy-session':'tok','x-academy-confirm':'yes'})).status,200);assert.equal(received.token,'tok');assert.equal(received.archive.toString(),'PGDMPdata');assert.equal(received.confirmed,true)}finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}});

test('running SQL blocks database management but allows both slots and cancellation',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),pending=new Map();let closed=0,transfers=0;
 f.config.createSql=()=>({run:slot=>new Promise((resolve,reject)=>pending.set(slot,{resolve,reject})),reset:slot=>{pending.get(slot)?.resolve({status:499});return {status:200}},close(){closed++}});
 f.config.runTransfer=async()=>{transfers++;return {code:0,output:Buffer.from('PGDMPdata')}};
 const lab=createPersistentPostgres(f.config);try{const start=await lab.start(true),token=start.body.session;const a=lab.query(token,'A','select 1'),b=lab.query(token,'B','select 2');assert.equal(pending.size,2);
 for(const result of [await lab.archive(token),await lab.selectDatabase(token,'academy'),await lab.restore(token,Buffer.from('PGDMPdata'),true),await lab.databases(token),await lab.session(token),await lab.stop(token)])assert.equal(result.status,409);
 assert.equal(transfers,0);assert.equal(closed,0);assert.equal((await lab.reset(token,'A')).status,200);assert.equal((await a).status,499);assert.equal((await lab.archive(token)).status,409);
 pending.get('B').reject(Error('query failed'));await assert.rejects(b,/query failed/);assert.equal((await lab.archive(token)).status,200);assert.equal(transfers,1);assert.equal((await lab.stop(token)).status,200)
 }finally{await lab.close();f.cleanup()}
}));

test('archive in progress blocks new queries until transfer completes',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake);let finish;f.config.runTransfer=()=>new Promise(resolve=>{finish=resolve});const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true),token=s.body.session;const operation=lab.archive(token);assert.equal((await lab.query(token,'A','select 1')).status,409);assert.equal((await lab.reset(token,'A')).status,409);finish({code:0,output:Buffer.from('PGDMPdata')});assert.equal((await operation).status,200);assert.equal((await lab.query(token,'A','select 1')).status,200);await lab.stop(token)}finally{await lab.close();f.cleanup()}}));

test('unconfirmed restore survives restart and blocks restore and deletion until explicit matching acknowledgement',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake);f.config.runTransfer=async()=>({started:true,code:null,timedOut:true});let first=createPersistentPostgres(f.config),second;
 try{const s=await first.start(true);assert.equal((await first.restore(s.body.session,Buffer.from('PGDMPdata'),true)).status,503);const recovery=(await first.status()).body.restoreRecovery;assert.match(recovery.operation,/^[0-9a-f]{32}$/);assert.equal(recovery.pending,'academy_pending_'+recovery.operation);assert.equal(recovery.restored,'academy_restored_'+recovery.operation);assert.equal((await first.restore(s.body.session,Buffer.from('PGDMPdata'),true)).status,409);assert.equal((await first.acknowledgeRestore(s.body.session,false,recovery.operation)).status,400);assert.equal((await first.acknowledgeRestore(s.body.session,true,null)).status,409);assert.equal((await first.acknowledgeRestore(s.body.session,true,'0'.repeat(32))).status,409);assert.equal((await first.stop(s.body.session)).status,200);assert.equal((await first.deleteDatabase(true)).status,409);await first.close();
 second=createPersistentPostgres(f.config);assert.deepEqual((await second.status()).body.restoreRecovery,recovery);const resumed=await second.resume();assert.equal(resumed.status,200);assert.equal((await second.restore(resumed.body.session,Buffer.from('PGDMPdata'),true)).status,409);assert.equal((await second.acknowledgeRestore(resumed.body.session,true,recovery.operation)).status,200);assert.equal((await second.status()).body.restoreRecovery,null);f.config.runTransfer=async()=>({code:0,output:Buffer.alloc(0)});await second.close();second=createPersistentPostgres(f.config);const again=await second.resume();assert.equal((await second.restore(again.body.session,Buffer.from('PGDMPdata'),true)).status,200);const completed=(await second.status()).body.restoreRecovery;assert.match(completed.operation,/^[0-9a-f]{32}$/);assert.equal((await second.acknowledgeRestore(again.body.session,true,completed.operation)).status,200);assert.equal((await second.status()).body.restoreRecovery,null);
 }finally{await first.close();await second?.close();f.cleanup()}
}));

test('damaged restore intent blocks restore and acknowledgement without changing it',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);const file=join(f.dir,'restore-intent.json');writeFileSync(file,'damaged');assert.deepEqual((await lab.status()).body.restoreRecovery,{corrupt:true});assert.equal((await lab.restore(s.body.session,Buffer.from('PGDMPdata'),true)).status,409);assert.equal((await lab.acknowledgeRestore(s.body.session,true,null)).status,409);assert.equal(readFileSync(file,'utf8'),'damaged');await lab.stop(s.body.session);assert.equal((await lab.deleteDatabase(true)).status,409);assert.ok(fake.getVolume())}finally{await lab.close();f.cleanup()}}));

test('restore intent is committed before database creation and retained until reviewed',()=>withoutEnv(async()=>{const {existsSync}=await import('node:fs');const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let observed=false;f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')&&args.at(-1).startsWith('CREATE DATABASE')){observed=existsSync(join(f.dir,'restore-intent.json'));assert.ok(observed)}return base(p,args,o)};f.config.runTransfer=async()=>({code:0,output:Buffer.alloc(0)});const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true);assert.equal((await lab.restore(s.body.session,Buffer.from('PGDMPdata'),true)).status,200);assert.equal(observed,true);assert.equal(existsSync(join(f.dir,'restore-intent.json')),true);const pending=(await lab.status()).body.restoreRecovery;assert.equal((await lab.acknowledgeRestore(s.body.session,true,pending.operation)).status,200);assert.equal(existsSync(join(f.dir,'restore-intent.json')),false)}finally{await lab.close();f.cleanup()}}));

test('restore acknowledgement API requires local origin and forwards exact confirmation and operation',async()=>{let received;const stub={acknowledgeRestore:async(...args)=>(received=args,{status:200,body:{ok:true}}),close:async()=>{}};const app=createApp(':memory:',{persistentPostgres:stub});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`,body={session:'token',confirmed:true,expectedOperation:'a'.repeat(32)};try{const send=headers=>fetch(base+'/api/persistent-postgres/acknowledge-restore',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});assert.equal((await send({})).status,403);assert.equal((await send({origin:base,'x-academy-development-proxy':'1'})).status,403);assert.equal(received,undefined);assert.equal((await send({origin:base})).status,200);assert.deepEqual(received,['token',true,'a'.repeat(32)])}finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}});

test('abrupt process termination during restore leaves a recoverable intent',{skip:process.platform==='win32',timeout:20000},()=>withoutEnv(async()=>{const {spawn}=await import('node:child_process');const dir=mkdtempSync(join(tmpdir(),'academy-pg-crash-'));const url=new URL('../server/persistent-postgres.js',import.meta.url).href;const script=`import {createPersistentPostgres} from ${JSON.stringify(url)};const fake=(${fakeDocker.toString()})();const lab=createPersistentPostgres({directory:process.env.TEST_DIR,runCommand:fake.run,createSql:()=>({close(){}}),runTransfer:()=>{console.log('RESTORE_DISPATCH');return new Promise(()=>setInterval(()=>{},1000))}});const started=await lab.start(true);if(started.status!==200)throw Error('start failed');await lab.restore(started.body.session,Buffer.from('PGDMPdata'),true);`;const child=spawn(process.execPath,['--input-type=module','-e',script],{env:{...process.env,TEST_DIR:dir},stdio:['ignore','pipe','pipe']});let output='',errors='',readyResolve,readyReject;const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject}),exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));child.stdout.on('data',b=>{output+=b;if(output.includes('RESTORE_DISPATCH'))readyResolve()});child.stderr.on('data',b=>errors+=b);child.once('error',readyReject);child.once('exit',()=>readyReject(Error('child exited: '+errors)));let timer;try{await Promise.race([ready,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('startup timeout: '+errors)),10000))]);child.kill('SIGKILL');const outcome=await exited;assert.equal(outcome.signal,'SIGKILL');const lab=createPersistentPostgres({directory:dir});try{const state=await lab.status();assert.equal(state.status,200);assert.match(state.body.restoreRecovery.operation,/^[0-9a-f]{32}$/);assert.equal(state.body.restoreRecovery.pending,'academy_pending_'+state.body.restoreRecovery.operation)}finally{await lab.close()}}finally{clearTimeout(timer);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited}rmSync(dir,{recursive:true,force:true})}}));

test('orphan restore intent prevents creation of a new persistent volume',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);try{writeFileSync(join(f.dir,'restore-intent.json'),'orphan');assert.deepEqual((await lab.status()).body.restoreRecovery,{corrupt:true});assert.equal((await lab.start(true)).status,409);assert.equal(fake.getVolume(),null);assert.equal(readFileSync(join(f.dir,'restore-intent.json'),'utf8'),'orphan')}finally{await lab.close();f.cleanup()}}));

test('a successful restore whose response is lost remains blocked across application restart',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake);f.config.runTransfer=async()=>({code:0,output:Buffer.alloc(0)});const first=createPersistentPostgres(f.config);let second;try{const started=await first.start(true);const discarded=await first.restore(started.body.session,Buffer.from('PGDMPdata'),true);assert.equal(discarded.status,200);const saved=(await first.status()).body.restoreRecovery;assert.equal(saved.restored,discarded.body.database);assert.equal((await first.restore(started.body.session,Buffer.from('PGDMPdata'),true)).status,409);assert.equal((await first.stop(started.body.session)).status,200);assert.equal((await first.deleteDatabase(true)).status,409);await first.close();second=createPersistentPostgres(f.config);assert.deepEqual((await second.status()).body.restoreRecovery,saved);const resumed=await second.resume();assert.equal((await second.restore(resumed.body.session,Buffer.from('PGDMPdata'),true)).status,409);assert.equal((await second.acknowledgeRestore(resumed.body.session,true,saved.operation)).status,200);assert.equal((await second.status()).body.restoreRecovery,null);assert.equal((await second.restore(resumed.body.session,Buffer.from('PGDMPdata'),true)).status,200)}finally{await first.close();await second?.close();f.cleanup()}}));

test('lost HTTP response after confirmed restore leaves server intent and blocks another restore',{timeout:20000},()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake);f.config.runTransfer=async()=>({code:0,output:Buffer.alloc(0)});const lab=createPersistentPostgres(f.config);let release,reported;const gate=new Promise(r=>release=r),completed=new Promise(r=>reported=r);let app,request;try{const started=await lab.start(true);const wrapped={...lab,restore:async(...args)=>{const result=await lab.restore(...args);reported(result);await gate;return result}};app=createApp(':memory:',{persistentPostgres:wrapped});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`,abort=new AbortController();request=fetch(base+'/api/persistent-postgres/restore',{method:'POST',headers:{origin:base,'content-type':'application/octet-stream','x-academy-session':started.body.session,'x-academy-confirm':'yes'},body:Buffer.from('PGDMPdata'),signal:abort.signal}).catch(e=>e);const outcome=await completed;assert.equal(outcome.status,200);abort.abort();const lost=await request;assert.equal(lost.name,'AbortError');release();const marker=(await lab.status()).body.restoreRecovery;assert.equal(marker.restored,outcome.body.database);assert.equal((await lab.restore(started.body.session,Buffer.from('PGDMPdata'),true)).status,409);assert.equal((await lab.acknowledgeRestore(started.body.session,true,marker.operation)).status,200);assert.equal((await lab.status()).body.restoreRecovery,null)}finally{release();await request;if(app){await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}else await lab.close();f.cleanup()}}));

test('selective deletion only drops explicitly confirmed generated non-current databases',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand,commands=[];f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')){commands.push(args);const sql=args.at(-1);if(sql.startsWith('SELECT datname'))return {code:0,output:'academy_restored_'+('a'.repeat(32))+'\n'};return {code:0,output:''}}return base(p,args,o)};const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true),token=s.body.session,restored='academy_restored_'+('a'.repeat(32)),pending='academy_pending_'+('b'.repeat(32));for(const name of ['academy','postgres','template1',restored+';DROP DATABASE academy',restored.toUpperCase(),'academy_restored_'+('z'.repeat(32))])assert.equal((await lab.deleteRestoredDatabase(token,name,true)).status,400);assert.equal((await lab.deleteRestoredDatabase(token,restored,false)).status,400);assert.equal((await lab.deleteRestoredDatabase('wrong',restored,true)).status,410);assert.equal(commands.length,0);assert.equal((await lab.selectDatabase(token,restored)).status,200);assert.equal((await lab.deleteRestoredDatabase(token,restored,true)).status,409);assert.equal(commands.length,1);assert.equal((await lab.deleteRestoredDatabase(token,pending,true)).status,200);const args=commands.at(-1);assert.equal(args.at(-1),'DROP DATABASE '+pending);assert.ok(args.includes('ON_ERROR_STOP=1'));assert.ok(!args.join(' ').includes('FORCE'));assert.equal((await lab.session(token)).body.database,restored);assert.ok(fake.getVolume())}finally{await lab.close();f.cleanup()}}));

test('selective deletion fails closed on active queries, restore intent or foreign Docker resources',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake);let finish;f.config.createSql=()=>({run:()=>new Promise(r=>finish=r),close(){},reset(){return {status:200}}});const base=f.config.runCommand;let drops=0;f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')&&args.at(-1).startsWith('DROP DATABASE'))drops++;return base(p,args,o)};const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true),name='academy_restored_'+('a'.repeat(32)),query=lab.query(s.body.session,'A','select 1');assert.equal((await lab.deleteRestoredDatabase(s.body.session,name,true)).status,409);finish({status:200});await query;writeFileSync(join(f.dir,'restore-intent.json'),'damaged');assert.equal((await lab.deleteRestoredDatabase(s.body.session,name,true)).status,409);unlinkSync(join(f.dir,'restore-intent.json'));fake.foreignContainer();assert.equal((await lab.deleteRestoredDatabase(s.body.session,name,true)).status,503);assert.equal(drops,0);assert.ok(fake.getVolume())}finally{finish?.({status:200});await lab.close();f.cleanup()}}));

test('selective deletion reports unknown outcome after Docker timeout without automatic retry',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let drops=0;f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')&&args.at(-1).startsWith('DROP DATABASE')){drops++;return {code:null,timedOut:true,output:''}}return base(p,args,o)};const lab=createPersistentPostgres(f.config);try{const s=await lab.start(true),r=await lab.deleteRestoredDatabase(s.body.session,'academy_pending_'+('b'.repeat(32)),true);assert.equal(r.status,503);assert.match(r.body.error,/не подтверждено/);assert.equal(drops,1);assert.ok(fake.getVolume())}finally{await lab.close();f.cleanup()}}));

test('selective deletion API requires local origin and forwards explicit parameters',async()=>{let args;const stub={deleteRestoredDatabase:async(...a)=>(args=a,{status:200,body:{ok:true}}),close:async()=>{}};const app=createApp(':memory:',{persistentPostgres:stub});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`,body={session:'s',database:'academy_restored_'+('a'.repeat(32)),confirmed:true};try{const send=headers=>fetch(base+'/api/persistent-postgres/delete-restored',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});assert.equal((await send({})).status,403);assert.equal((await send({origin:base,'x-academy-development-proxy':'1'})).status,403);assert.equal(args,undefined);assert.equal((await send({origin:base})).status,200);assert.deepEqual(args,['s',body.database,true])}finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}});

test('in-flight selective deletion excludes SQL, restore and volume management',()=>withoutEnv(async()=>{const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let finish,entered;const started=new Promise(r=>entered=r);f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')&&args.at(-1).startsWith('DROP DATABASE')){entered();return new Promise(r=>finish=r)}return base(p,args,o)};const lab=createPersistentPostgres(f.config);let deletion;try{const s=await lab.start(true),name='academy_restored_'+('c'.repeat(32));deletion=lab.deleteRestoredDatabase(s.body.session,name,true);await started;for(const result of [await lab.query(s.body.session,'A','select 1'),await lab.archive(s.body.session),await lab.restore(s.body.session,Buffer.from('PGDMPdata'),true),await lab.stop(s.body.session),await lab.databases(s.body.session),await lab.deleteDatabase(true)])assert.equal(result.status,409);finish({code:0,output:''});assert.equal((await deletion).status,200);assert.equal((await lab.stop(s.body.session)).status,200)}finally{finish?.({code:0,output:''});await deletion;await lab.close();f.cleanup()}}));

test('unconfirmed stop quarantines the session, retains lease and permits only a retry',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let failStop=true;
 f.config.runCommand=async(p,args,o)=>{if(args[2]==='stop'&&failStop)return {code:null,timedOut:true,output:''};return base(p,args,o)};
 const lab=createPersistentPostgres(f.config),other=createPersistentPostgres(f.config);
 try{
  const started=await lab.start(true),token=started.body.session;
  const result=await lab.stop(token);assert.equal(result.status,503);assert.equal(result.body.cleanupPending,true);
  const status=await lab.status();assert.equal(status.body.connected,true);assert.equal(status.body.cleanupPending,true);
  assert.deepEqual((await lab.resume()).body,{ok:true,session:token,cleanupPending:true});
  assert.deepEqual((await lab.session(token)).body,{ok:true,session:token,cleanupPending:true});
  for(const op of [await lab.query(token,'A','SELECT 1'),await lab.reset(token,'A'),await lab.archive(token),await lab.databases(token),await lab.selectDatabase(token,'academy'),await lab.restore(token,Buffer.from('PGDMPdata'),true),await lab.acknowledgeRestore(token,true,null),await lab.deleteRestoredDatabase(token,'academy_pending_'+('a'.repeat(32)),true)]){
   assert.equal(op.status,409);assert.equal(op.body.cleanupPending,true);
  }
  assert.equal((await other.resume()).status,409);assert.equal((await lab.deleteDatabase(true)).status,409);
  failStop=false;const retry=await lab.stop(token);assert.equal(retry.status,200);assert.match(retry.body.stopRecovery.operation,/^[0-9a-f]{32}$/);assert.equal((await lab.status()).body.cleanupPending,false);
  assert.equal((await other.resume()).status,409);assert.equal((await other.acknowledgeStop(true,retry.body.stopRecovery.operation)).status,200);
  const resumed=await other.resume();assert.equal(resumed.status,200);assert.equal((await other.stop(resumed.body.session)).status,200);
 }finally{failStop=false;await lab.close();await other.close();f.cleanup()}
}));

test('persistent close waits for all in-flight SQL before closing connections and stopping Docker',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),pending=new Map();let closedSql=0,wake;
 f.config.createSql=()=>({run:slot=>new Promise((resolve,reject)=>pending.set(slot,{resolve,reject})),reset(){},close(){closedSql++}});
 f.config.delay=()=>new Promise(resolve=>wake=resolve);
 const lab=createPersistentPostgres(f.config),other=createPersistentPostgres(f.config);let closing,a,b;
 try{
  const started=await lab.start(true),token=started.body.session;
  a=lab.query(token,'A','SELECT 1');b=lab.query(token,'B','SELECT 2');
  closing=lab.close();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closedSql,0);assert.equal(fake.calls.some(x=>x.args[2]==='stop'),false);
  assert.equal((await lab.query(token,'A','SELECT 3')).status,409);assert.equal((await other.resume()).status,409);
  pending.get('A').resolve({status:200});await a;wake();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closedSql,0);assert.equal(fake.calls.some(x=>x.args[2]==='stop'),false);
  pending.get('B').reject(Error('query failed'));await assert.rejects(b,/query failed/);wake();await closing;
  assert.equal(closedSql,1);assert.equal(fake.getContainer().State.Running,false);
  const resumed=await other.resume();assert.equal(resumed.status,200);assert.equal((await other.stop(resumed.body.session)).status,200);
 }finally{pending.get('A')?.resolve({status:200});pending.get('B')?.resolve({status:200});wake?.();await a?.catch(()=>{});await b?.catch(()=>{});await closing;await lab.close();await other.close();f.cleanup()}
}));

test('HTTP API reports cleanup-only state and does not disclose credentials after unconfirmed stop',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),baseCommand=f.config.runCommand;let failStop=true;
 f.config.runCommand=async(p,args,o)=>args[2]==='stop'&&failStop?{code:1,output:''}:baseCommand(p,args,o);
 const lab=createPersistentPostgres(f.config),app=createApp(':memory:',{persistentPostgres:lab});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const post=async(path,body={})=>{const r=await fetch(base+'/api/persistent-postgres/'+path,{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()}};
 try{
  const started=await post('start',{confirmed:true});assert.equal(started.status,200);const token=started.body.session;
  const stopped=await post('stop',{session:token});assert.equal(stopped.status,503);assert.equal(stopped.body.cleanupPending,true);
  const session=await post('resume');assert.deepEqual(session.body,{ok:true,session:token,cleanupPending:true});
  const query=await post('query',{session:token,slot:'A',query:'select 1'});assert.equal(query.status,409);assert.equal(query.body.cleanupPending,true);
  assert.equal((await post('status')).body.cleanupPending,true);
  failStop=false;assert.equal((await post('stop',{session:token})).status,200);
 }finally{failStop=false;await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close();f.cleanup()}
}));

test('uncertain stop persists across restart and requires matching explicit manual acknowledgement',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let failStop=true,stops=0;
 f.config.runCommand=async(p,args,o)=>{if(args[2]==='stop'){stops++;if(failStop)return {code:null,timedOut:true,output:''}}return base(p,args,o)};
 const first=createPersistentPostgres(f.config);let second;
 try{
  const started=await first.start(true);assert.equal((await first.stop(started.body.session)).status,503);
  const marker=(await first.status()).body.stopRecovery;assert.match(marker.operation,/^[0-9a-f]{32}$/);
  assert.equal((await first.acknowledgeStop(true,marker.operation)).status,409);
  await first.close();assert.equal(stops,1,'shutdown must not repeat uncertain Docker stop automatically');
  second=createPersistentPostgres(f.config);assert.deepEqual((await second.status()).body.stopRecovery,marker);
  assert.equal((await second.resume()).status,409);assert.equal((await second.deleteDatabase(true)).status,409);
  assert.equal((await second.acknowledgeStop(false,marker.operation)).status,400);
  assert.equal((await second.acknowledgeStop(true,'0'.repeat(32))).status,409);
  assert.deepEqual((await second.status()).body.stopRecovery,marker);
  assert.equal((await second.acknowledgeStop(true,marker.operation)).status,200);
  failStop=false;const resumed=await second.resume();assert.equal(resumed.status,200);assert.equal((await second.stop(resumed.body.session)).status,200);
  assert.equal((await second.status()).body.stopRecovery,null);
 }finally{failStop=false;await first.close();await second?.close();f.cleanup()}
}));

test('corrupted or orphan stop intent blocks creation, deletion and automatic acknowledgement',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config),file=join(f.dir,'stop-intent.json');
 try{
  writeFileSync(file,'damaged');assert.deepEqual((await lab.status()).body.stopRecovery,{corrupt:true});
  assert.equal((await lab.start(true)).status,409);assert.equal((await lab.acknowledgeStop(true,'a'.repeat(32))).status,409);assert.equal(readFileSync(file,'utf8'),'damaged');
  unlinkSync(file);const s=await lab.start(true);assert.equal((await lab.stop(s.body.session)).status,200);
  writeFileSync(file,'damaged');assert.deepEqual((await lab.status()).body.stopRecovery,{corrupt:true});assert.equal((await lab.resume()).status,409);assert.equal((await lab.deleteDatabase(true)).status,409);
  assert.equal((await lab.acknowledgeStop(true,'a'.repeat(32))).status,409);assert.equal(readFileSync(file,'utf8'),'damaged');assert.ok(fake.getVolume());
 }finally{await lab.close();f.cleanup()}
}));

test('stop acknowledgement API requires local origin and an explicit exact operation',async()=>{
 let forwarded;const app=createApp(':memory:',{persistentPostgres:{acknowledgeStop:async(...args)=>(forwarded=args,{status:200,body:{ok:true}}),close:async()=>{}}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`,payload={confirmed:true,expectedOperation:'a'.repeat(32)};
 const post=headers=>fetch(base+'/api/persistent-postgres/acknowledge-stop',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(payload)});
 try{assert.equal((await post({})).status,403);assert.equal((await post({origin:base,'x-academy-development-proxy':'1'})).status,403);assert.equal(forwarded,undefined);assert.equal((await post({origin:base})).status,200);assert.deepEqual(forwarded,[true,payload.expectedOperation])}
 finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('SIGKILL during Docker stop leaves a durable intent for the next process',{skip:process.platform==='win32',timeout:20000},()=>withoutEnv(async()=>{
 const {spawn}=await import('node:child_process');const fake=fakeDocker(),f=fixture(fake),initial=createPersistentPostgres(f.config);let child,exited;
 try{
  const first=await initial.start(true);assert.equal((await initial.stop(first.body.session)).status,200);await initial.close();
  const moduleURL=new URL('../server/persistent-postgres.js',import.meta.url).href;
  const script=`import {readFileSync} from 'node:fs';import {join} from 'node:path';import {createPersistentPostgres} from ${JSON.stringify(moduleURL)};
   const dir=process.argv[1],r=JSON.parse(readFileSync(join(dir,'database.json'),'utf8')),name='academy-persistent-pg-'+r.id,volume='academy-pgdata-'+r.id;let running=false;
   const run=async(_p,args)=>{if(args[0]==='context')return {code:0,output:r.endpoint};const a=args.slice(2);if(a[0]==='volume'&&a[1]==='inspect')return {code:0,output:JSON.stringify([{Name:volume,Labels:{'academy.persistent-postgres':r.id}}])};if(a[0]==='inspect')return {code:0,output:JSON.stringify([{Id:'a'.repeat(64),Name:'/'+name,Config:{Labels:{'academy.persistent-postgres':r.id},Image:'postgres:17'},HostConfig:{PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1'}]}},Mounts:[{Type:'volume',Name:volume,Destination:'/var/lib/postgresql/data'}],State:{Running:running}}])};if(a[0]==='start'){running=true;return {code:0,output:''}}if(a[0]==='stop'){process.stdout.write('STOP_ENTERED\\n');return new Promise(()=>setInterval(()=>{},1000))}if(a[0]==='port')return {code:0,output:'127.0.0.1:25432'};return {code:0,output:''}};
   const lab=createPersistentPostgres({directory:dir,runCommand:run,createSql:()=>({close(){}})});const started=await lab.resume();if(started.status!==200)throw Error(JSON.stringify(started));await lab.stop(started.body.session);`;
  child=spawn(process.execPath,['--input-type=module','-e',script,f.dir],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});let output='',errors='';child.stderr.on('data',d=>errors+=d);
  exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
  const ready=new Promise((resolve,reject)=>{child.stdout.on('data',d=>{output+=d;if(output.includes('STOP_ENTERED'))resolve()});child.once('error',reject);child.once('exit',()=>reject(Error('child exited before stop '+errors)))});
  let timer;try{await Promise.race([ready,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('child timed out '+errors)),10000))])}finally{clearTimeout(timer)}
  const raw=JSON.parse(readFileSync(join(f.dir,'stop-intent.json'),'utf8'));assert.match(raw.operation,/^[0-9a-f]{32}$/);
  child.kill('SIGKILL');assert.equal((await exited).signal,'SIGKILL');
  const next=createPersistentPostgres(f.config);try{assert.equal((await next.status()).body.stopRecovery.operation,raw.operation);assert.equal((await next.resume()).status,409);assert.equal((await next.acknowledgeStop(true,raw.operation)).status,200)}finally{await next.close()}
 }finally{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited}await initial.close();f.cleanup()}
}));

test('failed intent creation closes SQL but never dispatches Docker stop',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake);let closed=0;f.config.createSql=()=>({close(){closed++},run:async()=>({status:200}),reset(){return {status:200}}});
 const lab=createPersistentPostgres(f.config),file=join(f.dir,'stop-intent.json');
 try{
  const started=await lab.start(true);writeFileSync(file,'damaged');const result=await lab.stop(started.body.session);
  assert.equal(result.status,503);assert.equal(result.body.cleanupPending,true);assert.equal(closed,1);
  assert.equal(fake.calls.some(x=>x.args[2]==='stop'),false);assert.deepEqual((await lab.status()).body.stopRecovery,{corrupt:true});
  assert.equal((await lab.query(started.body.session,'A','select 1')).body.cleanupPending,true);
 }finally{await lab.close();f.cleanup()}
}));

test('persistent session pins readiness, status, archive, restore and stop to inspected Docker ID',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand,transferCalls=[];
 f.config.runCommand=async(p,args,o)=>{if(args.includes('psql')){const query=args.at(-1);return {code:0,output:query.startsWith('SELECT datname')?'academy_restored_'+('a'.repeat(32))+'\n':''}}return base(p,args,o)};
 f.config.runTransfer=async(_p,args,opts)=>{transferCalls.push(args);return {code:0,output:opts.input?Buffer.alloc(0):Buffer.from('PGDMPdata')}};
 const lab=createPersistentPostgres(f.config);try{
  const started=await lab.start(true),id=fake.getContainer().Id,token=started.body.session;assert.equal(started.status,200);assert.match(id,/^[a-f0-9]{64}$/);
  const ready=fake.calls.find(x=>x.args.includes('pg_isready'));assert.equal(ready.args[3],id);
  assert.equal((await lab.session(token)).status,200);assert.equal((await lab.archive(token)).status,200);assert.equal(transferCalls[0][5],id);
  assert.equal((await lab.databases(token)).status,200);assert.equal((await lab.restore(token,Buffer.from('PGDMPdata'),true)).status,200);assert.equal(transferCalls[1][6],id);
  assert.equal((await lab.stop(token)).status,200);const stopped=fake.calls.filter(x=>x.args[2]==='stop').at(-1);assert.equal(stopped.args.at(-1),id);
 }finally{await lab.close();f.cleanup()}
}));

test('name reuse between persistent inspection and stop cannot redirect the Docker stop command',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let foreignStopped=false,original;
 f.config.runCommand=async(p,args,o)=>{
  if(args[2]==='stop'){
   const target=args.at(-1);foreignStopped=target!==original.Id;
   if(target===original.Id){original.Name='/renamed-outside';original.State.Running=false;return {code:0,output:''}}
   return {code:0,output:''};
  }
  return base(p,args,o);
 };
 const lab=createPersistentPostgres(f.config);try{
  const started=await lab.start(true);original=fake.getContainer();const result=await lab.stop(started.body.session);
  assert.equal(foreignStopped,false);assert.equal(result.status,200);assert.equal((await lab.status()).body.stopRecovery,null);
 }finally{await lab.close();f.cleanup()}
}));

test('container name reused after removal prevents volume deletion',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let replacement=false,originalId,removedTarget,volRemoved=false;
 f.config.runCommand=async(p,args,o)=>{
  if(args[2]==='rm'){removedTarget=args[3];const result=await base(p,args,o);replacement=true;return result}
  if(replacement&&args[2]==='inspect'&&args[3]!==originalId)return {code:0,output:JSON.stringify([{Id:'b'.repeat(64),Name:'/'+args[3],Config:{Labels:{},Image:'foreign'}}])};
  if(args[2]==='volume'&&args[3]==='rm')volRemoved=true;
  return base(p,args,o);
 };
 const lab=createPersistentPostgres(f.config);try{
  const s=await lab.start(true);originalId=fake.getContainer().Id;assert.equal((await lab.stop(s.body.session)).status,200);
  const result=await lab.deleteDatabase(true);assert.equal(result.status,503);assert.equal(removedTarget,originalId);assert.equal(volRemoved,false);assert.ok(fake.getVolume());assert.equal((await lab.status()).body.deleting,true);
 }finally{await lab.close();f.cleanup()}
}));

test('ambiguous Docker run ID or malformed inspect never publishes connection credentials',()=>withoutEnv(async()=>{
 for(const mode of ['run','inspect']){
  const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;
  f.config.runCommand=async(p,args,o)=>{
   const result=await base(p,args,o);
   if(mode==='run'&&args[2]==='run')return {...result,output:'ambiguous-id'};
   if(mode==='inspect'&&args[2]==='inspect'&&result.code===0){const data=JSON.parse(result.output);data[0].Id='short';return {...result,output:JSON.stringify(data)}}
   return result;
  };
  const lab=createPersistentPostgres(f.config);try{
   const started=await lab.start(true);assert.equal(started.status,503);assert.equal(started.body.password,undefined);assert.equal(started.body.session,undefined);
   assert.equal(fake.calls.some(x=>x.args.includes('pg_isready')),false);assert.ok(fake.getVolume());
  }finally{await lab.close();f.cleanup()}
 }
}));

test('renamed active persistent container remains pinned by ID, not redirected by its old name',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);
 try{const started=await lab.start(true),id=fake.getContainer().Id;fake.getContainer().Name='/renamed-outside';
  const session=await lab.session(started.body.session);assert.equal(session.status,200);
  const inspected=fake.calls.filter(x=>x.args[2]==='inspect').at(-1);assert.equal(inspected.args[3],id);
  assert.equal((await lab.stop(started.body.session)).status,200);assert.equal(fake.calls.filter(x=>x.args[2]==='stop').at(-1).args.at(-1),id);
 }finally{await lab.close();f.cleanup()}
}));

test('changed active container ID quarantines connection instead of silently reattaching',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config),other=createPersistentPostgres(f.config);
 try{const started=await lab.start(true),token=started.body.session;fake.getContainer().Id='b'.repeat(64);
  const checked=await lab.session(token);assert.equal(checked.status,503);assert.equal(checked.body.cleanupPending,true);assert.equal(checked.body.password,undefined);
  assert.equal((await lab.query(token,'A','SELECT 1')).body.cleanupPending,true);assert.match((await lab.status()).body.stopRecovery.operation,/^[0-9a-f]{32}$/);
  assert.equal((await other.resume()).status,409);assert.equal(fake.calls.filter(x=>x.args[2]==='run').length,1);
 }finally{await lab.close();await other.close();f.cleanup()}
}));

test('missing persistent container cannot be recreated without explicit manual confirmation',()=>withoutEnv(async()=>{
 const fake=fakeDocker(),f=fixture(fake),lab=createPersistentPostgres(f.config);
 try{const started=await lab.start(true);assert.equal((await lab.stop(started.body.session)).status,200);fake.dropContainer();
  const first=await lab.resume();assert.equal(first.status,409);assert.equal(first.body.containerMissing,true);assert.equal(fake.calls.filter(x=>x.args[2]==='run').length,1);assert.ok(fake.getVolume());
  const no=await lab.resume({confirmedCreate:false});assert.equal(no.body.containerMissing,true);assert.equal(fake.calls.filter(x=>x.args[2]==='run').length,1);
  const confirmed=await lab.resume({confirmedCreate:true});assert.equal(confirmed.status,200);assert.equal(fake.calls.filter(x=>x.args[2]==='run').length,2);assert.equal((await lab.stop(confirmed.body.session)).status,200);
 }finally{await lab.close();f.cleanup()}
}));

test('HTTP resume forwards only explicit boolean confirmation for recreation',async()=>{
 const received=[],app=createApp(':memory:',{persistentPostgres:{resume:async opts=>(received.push(opts.confirmedCreate),{status:200,body:{ok:true}}),close:async()=>{}}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 try{for(const body of [{},{confirmedCreate:'true'},{confirmedCreate:true}]){const r=await fetch(base+'/api/persistent-postgres/resume',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200)}assert.deepEqual(received,[false,false,true])}
 finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('unexpected filtered Docker list output is treated as unknown rather than absence',()=>withoutEnv(async()=>{
 for(const resource of ['container','volume']){
  const fake=fakeDocker(),f=fixture(fake),base=f.config.runCommand;let interfere=false;
  f.config.runCommand=async(p,args,o)=>{
   if(interfere&&resource==='container'&&args[2]==='inspect')return {code:1,output:''};
   if(interfere&&resource==='container'&&args[2]==='ps')return {code:0,output:'unexpected\n'};
   if(interfere&&resource==='volume'&&args[2]==='volume'&&args[3]==='inspect')return {code:1,output:''};
   if(interfere&&resource==='volume'&&args[2]==='volume'&&args[3]==='ls')return {code:0,output:'unexpected\n'};
   return base(p,args,o);
  };
  const lab=createPersistentPostgres(f.config);try{const started=await lab.start(true);assert.equal((await lab.stop(started.body.session)).status,200);interfere=true;
   const result=await lab.resume({confirmedCreate:true});assert.equal(result.status,409);assert.equal(fake.calls.filter(x=>x.args[2]==='run').length,1);assert.ok(fake.getVolume());
  }finally{await lab.close();f.cleanup()}
 }
}));
