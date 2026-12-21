import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {validateCatalog} from '../scripts/validate-content.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='worker-pool-cancellation');

test('worker pool chapter validates, follows concurrency chapters and grades its quiz',()=>{
 assert.deepEqual(validateCatalog(catalog),[]);
 assert.deepEqual(catalog.modules.find(m=>m.id==='concurrency').lessons,['context','channels','mutex',lesson.id]);
 assert.equal(lesson.exercise,undefined);
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 answers.forEach(a=>a.answer=1);assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
});

test('published worker pool passes trusted Go concurrency and cancellation fixtures',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const root=mkdtempSync(join(tmpdir(),'academy-go-worker-pool-'));
 try{
  writeFileSync(join(root,'go.mod'),'module example.test/workerpool\n\ngo 1.26\n');
  writeFileSync(join(root,'pool.go'),lesson.content.blocks.find(b=>b.type==='code'&&b.language==='go').text+'\n');
  copyFileSync(new URL('./fixtures/go-worker-pool/pool_test.go',import.meta.url),join(root,'pool_test.go'));
  const result=spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:root,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
  assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('chapter quiz hides answers and passed progress survives backup import',async()=>{
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=(path,method='GET',body)=>fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});
 try{
  const published=await(await req('/api/catalog')).json(),item=published.lessons.find(l=>l.id===lesson.id);
  assert.ok(item.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  const response=await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:lesson.quiz.revision,answers});
  assert.equal(response.status,200);assert.equal((await response.json()).passed,true);
  const backup=await(await req('/api/backup')).json();assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===lesson.id));
  assert.equal((await req('/api/backup/import','POST',backup)).status,200);
  const state=await(await req('/api/state')).json();assert.equal(state.progress.find(p=>p.lesson===lesson.id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
