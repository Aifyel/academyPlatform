import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createApp} from '../server/app.js';
import {defaultAssignments,loadProjectAssignment,validateProjectAssignments} from '../server/project-assignments.js';
import {createDockerRunner as realCreateDockerRunner} from '../server/runner.js';
import {mockRunner} from './fixtures/mock-runner-docker.js';
const id='ttl-cache',spec=loadProjectAssignment(id);
const reference=readFileSync(new URL('./fixtures/ttl-cache/reference.go',import.meta.url),'utf8');
const names=['TestAcademyCacheBasics','TestAcademyCacheExpiryBoundary','TestAcademyCacheLRUEviction','TestAcademyCacheExpiredBeforeEviction','TestAcademyCacheLenCountsLiveOnly','TestAcademyCacheConcurrentAccess'];

test('ttl-cache assignment registers its complete contract and trusted tests',()=>{
 assert.deepEqual(validateProjectAssignments(defaultAssignments),[]);
 assert.deepEqual(spec.tests,names);
 const item=defaultAssignments.assignments.find(a=>a.id===id);assert.match(item.description,/ErrInvalid/);assert.match(item.description,/вытесняется наименее недавняя/);
});

test('ttl-cache assignment records an attempt and completion and restores them from backup',async()=>{
 let submitted;const runner={runProject:async x=>(submitted=x,{status:'Accepted',message:'ok',output:''})};const app=createApp(':memory:',{runner});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:undefined,body:body?JSON.stringify(body):undefined});assert.ok(r.ok,`${path}: ${r.status}`);return r.json()};
 try{
  const item=(await req('/api/project-assignments')).find(x=>x.id===id);assert.deepEqual(Object.keys(item).sort(),['description','id','title']);
  const files=[{path:'main.go',content:reference}],project=await req('/api/go-projects','POST',{title:'Кэш',files});
  const result=await req(`/api/go-projects/${project.id}/run`,'POST',{files,mode:'assignment',assignment:id,confirmed:true});
  assert.equal(result.historySaved,true);assert.equal(result.progressSaved,true);assert.equal(submitted.assignment,id);
  const backup=await req('/api/backup');assert.ok(backup.data.project_attempts.some(a=>a.assignment_id===id));await req('/api/backup/import','POST',backup);
  const state=await req('/api/state');assert.ok(state.practiceCompletions.some(a=>a.kind==='project'&&a.assignment_id===id));
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('mock Docker stages trusted ttl-cache tests and requires every test event',async()=>{
 let output='',saw=false;const createDockerRunner=mockRunner(realCreateDockerRunner);
 const runner=createDockerRunner({runCommand:async(_cmd,args)=>{
  if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};
  if(args[2]==='run'){
   const dir=args.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];assert.equal(await readFile(join(dir,'academy_check_test.go'),'utf8'),spec.source);assert.ok(args.includes('--network=none'));saw=true;return {code:0,output};
  }return {code:0,output:''};
 }});
 try{
  const run=()=>runner.runProject({files:[{path:'main.go',content:reference}],mode:'assignment',assignment:id});
  output=[{Action:'pass',Test:names[0]},{Action:'pass',Package:'academy.local/project'}].map(JSON.stringify).join('\n');assert.equal((await run()).status,'Internal Error');
  output=[...names.map(Test=>({Action:'pass',Test})),{Action:'pass',Package:'academy.local/project'}].map(JSON.stringify).join('\n');assert.equal((await run()).status,'Accepted');assert.equal(saw,true);
 }finally{await runner.close()}
});

test('trusted ttl-cache reference passes concurrent tests and broken variants fail',{skip:!process.env.ACADEMY_TEST_GO,timeout:120000},()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-ttlcache-'));try{
  writeFileSync(join(dir,'go.mod'),'module academy.local/project\n\ngo 1.26\n');writeFileSync(join(dir,'academy_check_test.go'),spec.source);
  const run=(source,race)=>{writeFileSync(join(dir,'main.go'),source);return spawnSync(process.env.ACADEMY_TEST_GO,['test',...(race?['-race','-count=3']:['-count=1']),'./...'],{cwd:dir,encoding:'utf8',timeout:90000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}})};
  let result=run(reference,true);assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
  for(const [before,after] of [['c.order.MoveToFront(el)','_ = el'],['!c.now().Before(entry.expiresAt)','c.now().Before(entry.expiresAt)']]){
   assert.ok(reference.includes(before));result=run(reference.replaceAll(before,after),false);assert.equal(result.status,1,`${result.error||''}\n${result.stdout}\n${result.stderr}`);assert.match(result.stdout,/--- FAIL: TestAcademyCache/);
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('real Docker grades the reference and rejects broken cache',{skip:process.env.ACADEMY_DOCKER_INTEGRATION!=='1',timeout:240000},async()=>{
 const runner=realCreateDockerRunner();try{
  const run=content=>runner.runProject({files:[{path:'main.go',content}],mode:'assignment',assignment:id});
  const good=await run(reference);assert.equal(good.status,'Accepted',JSON.stringify(good));
  const broken=reference.replace('!c.now().Before(entry.expiresAt)','c.now().Before(entry.expiresAt)');assert.notEqual(broken,reference);
  const bad=await run(broken);assert.equal(bad.status,'Wrong Answer',JSON.stringify(bad));
 }finally{await runner.close()}
});
