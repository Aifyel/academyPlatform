import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createApp} from '../server/app.js';
import {defaultAssignments,loadProjectAssignment,validateProjectAssignments} from '../server/project-assignments.js';
import {createLocalGoRunner} from '../server/runner.js';
const id='service-log-report';
const reference=readFileSync(new URL('./fixtures/service-log-report/reference.go',import.meta.url),'utf8');
const spec=loadProjectAssignment(id);
const names=['TestAcademyReportEmptyAndSorted','TestAcademyReportInvalidInput','TestAcademyReportLimits','TestAcademyReportIOErrors','TestAcademyReportDuplicateKeys'];

test('log reporting project and all named trusted tests are registered',()=>{
 assert.deepEqual(validateProjectAssignments(defaultAssignments),[]);assert.deepEqual(spec.tests,names);
 const task=defaultAssignments.assignments.find(a=>a.id===id);assert.match(task.description,/Run\(input io.Reader, output io.Writer\) error/);assert.match(task.description,/10000/);
});

test('project API records the selected assignment, attempt and completion through backup',async()=>{
 let submitted;const runner={runProject:async x=>(submitted=x,{status:'Accepted',message:'ok',output:''})};
 const app=createApp(':memory:',{runner});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,`${path}: ${r.status}`);return r.json()};
 try{
  const item=(await req('/api/project-assignments')).find(x=>x.id===id);assert.deepEqual(Object.keys(item).sort(),['description','id','title']);
  const files=[{path:'main.go',content:'package main'}];const project=await req('/api/go-projects','POST',{title:'Отчёт',files});
  const result=await req(`/api/go-projects/${project.id}/run`,'POST',{files,mode:'assignment',assignment:id,confirmed:true});
  assert.equal(result.historySaved,true);assert.equal(result.progressSaved,true);assert.equal(submitted.assignment,id);
  const backup=await req('/api/backup');assert.ok(backup.data.project_attempts.some(a=>a.assignment_id===id));
  await req('/api/backup/import','POST',backup);const state=await req('/api/state');assert.ok(state.practiceCompletions.some(a=>a.kind==='project'&&a.assignment_id===id));
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('trusted reference passes and broken classifications fail authored tests',{skip:!process.env.ACADEMY_TEST_GO,timeout:120000},()=>{
 const dir=mkdtempSync(join(tmpdir(),'academy-log-report-'));
 try{
  writeFileSync(join(dir,'go.mod'),'module academy.local/project\n\ngo 1.26\n');writeFileSync(join(dir,'academy_check_test.go'),spec.source);
  const run=source=>{writeFileSync(join(dir,'main.go'),source);return spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:dir,encoding:'utf8',timeout:90000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}})};
  const ok=run(reference);assert.equal(ok.status,0,`${ok.error||''}\n${ok.stdout}\n${ok.stderr}`);
  const broken=reference.replace('if *status>=500','if *status>=400');assert.notEqual(broken,reference);
  const rejected=run(broken);assert.notEqual(rejected.status,0);assert.match(rejected.stdout,/FAIL.*TestAcademyReportEmptyAndSorted/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('real Docker grades reference and rejects broken report',{skip:process.env.ACADEMY_DOCKER_INTEGRATION!=='1',timeout:240000},async()=>{
 const runner=createLocalGoRunner();try{
  const run=content=>runner.runProject({files:[{path:'main.go',content}],mode:'assignment',assignment:id});
  const good=await run(reference);assert.equal(good.status,'Accepted',JSON.stringify(good));
  const bad=await run(reference.replace('if *status>=500','if *status>=400'));assert.equal(bad.status,'Wrong Answer',JSON.stringify(bad));
 }finally{await runner.close()}
});
