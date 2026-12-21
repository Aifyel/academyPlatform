import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApp} from '../server/app.js';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {calculate,defaultInputs} from '../src/designMath.js';
import {designCaseForLesson} from '../shared/design-lesson-cases.js';
import {validateDesignCases,emptyCaseContent} from '../server/design-cases.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url)));
const cases=JSON.parse(readFileSync(new URL('../content/design-cases.json',import.meta.url)));
test('published system design module has linked lessons, substantive quizzes and case material',()=>{
 const module=catalog.modules.find(m=>m.id==='system-design');assert.equal(module.lessons.length,24);assert.equal(cases.cases.length,8);assert.deepEqual(validateDesignCases(cases),[]);
 for(const id of module.lessons){const lesson=catalog.lessons.find(l=>l.id===id);assert.ok(lesson);assert.equal(lesson.module,module.id);assert.equal(lesson.quiz.questions.length,5);assert.ok(lesson.content.blocks.some(b=>b.type==='lessonLink'));assert.ok(lesson.content.blocks.filter(b=>b.type==='paragraph').length>=4)}
 for(const [index,id] of module.lessons.entries()){const lesson=catalog.lessons.find(l=>l.id===id);const link=lesson.content.blocks.find(b=>b.type==='lessonLink');assert.equal(link.lesson,module.lessons[(index+1)%module.lessons.length]);const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);for(const a of answers)a.answer=(a.answer+1)%3;assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false)}
 for(const item of cases.cases){assert.ok(item.questions.length>=3);assert.ok(item.criteria.length>=3)}
});
test('published case supports a saved design, draft, manual submission and backup restoration',async()=>{
 const app=createApp(':memory:',{designCases:cases});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 async function req(path,method='GET',body){const r=await fetch(base+'/api'+path,{method,headers:{origin:base,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()}}
 try{const task=cases.cases[0];const listing=await req('/design-cases');assert.equal(listing.data.length,8);const design=(await req('/designs','POST',{title:'Рабочая схема',diagram:{nodes:[],edges:[]}})).data;const content=emptyCaseContent(task);content.designId=design.id;content.designVersion=design.version;for(const q of task.questions)content.answers[q.id]='Решение и обоснование';for(const criterion of task.criteria)content.checks[criterion.id]=true;
 assert.equal((await req(`/design-cases/${task.id}/draft`,'PUT',{version:0,content})).status,200);const id='a1000000-0000-4000-8000-000000000001';assert.equal((await req(`/design-cases/${task.id}/submit`,'POST',{version:1,requestId:id,confirmed:true})).status,201);const detail=(await req('/design-case-attempts/'+id)).data;assert.equal(detail.case.id,task.id);assert.equal(detail.designTitle,'Рабочая схема');assert.deepEqual(detail.content,content);const backup=(await req('/backup')).data;assert.equal((await req('/design-case-attempts/'+id,'DELETE',{confirmed:true})).status,200);assert.equal((await req('/backup/import','POST',backup)).status,200);assert.equal((await req('/design-case-attempts/'+id)).data.case.id,task.id);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('new system design quiz is graded through the public API without exposing answers',async()=>{
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 try{const lesson=catalog.lessons.find(l=>l.id==='sd-replication');let res=await fetch(base+'/api/catalog');let published=(await res.json()).lessons.find(l=>l.id===lesson.id);assert.ok(published.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));res=await fetch(base+'/api/lessons/sd-replication/quiz',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({revision:lesson.quiz.revision,answers:lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}))})});assert.equal(res.status,200);assert.equal((await res.json()).passed,true);const state=await (await fetch(base+'/api/state')).json();assert.equal(state.progress.find(p=>p.lesson===lesson.id).quiz_passed,1);
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('worked examples align with published case assumptions and calculator units',()=>{
 const byId=id=>cases.cases.find(item=>item.id===id);assert.match(byId('notification-worker').description,/4000 событий\/с/);assert.match(byId('inventory-orders').description,/последний товар/);assert.match(byId('media-upload').description,/10 000 файлов/);
 const queue=calculate({...defaultInputs,arrival:4000,processing:3000,duration:60});assert.equal(queue.queue,60000);assert.equal(60000/(5000-1000),15);
 const storage=calculate({...defaultInputs,records:10000*90,recordSize:5*1024**2,unit:'GiB'});assert.equal(storage.storage,4500000/1024);assert.equal((storage.storage/1024).toFixed(2),'4.29');
 for(const id of ['sd-worked-notifications','sd-worked-inventory','sd-worked-media']){const lesson=catalog.lessons.find(l=>l.id===id);assert.ok(lesson);assert.equal(lesson.content.blocks.filter(b=>b.type==='paragraph').length,7)}
});

test('remaining case walkthroughs match cases, calculations, and public quiz flow',async()=>{
 const pairs=[['sd-worked-tasks','tenant-task-api'],['sd-worked-rate-limit','rate-limits'],['sd-worked-search','catalog-search'],['sd-worked-chat','private-chat']];
 for(const [lessonId,caseId] of pairs){const lesson=catalog.lessons.find(l=>l.id===lessonId),task=cases.cases.find(c=>c.id===caseId);assert.ok(lesson&&task);assert.equal(lesson.content.blocks.filter(b=>b.type==='paragraph').length,7);assert.ok(lesson.content.blocks.some(b=>b.parts?.some(p=>p.text?.includes(task.title))))}
 const load=calculate({...defaultInputs,requests:864000,peak:4,readPercent:80});assert.equal(load.avg,10);assert.equal(load.peak,40);assert.equal(load.read,32);assert.equal(load.write,8);assert.equal(5000*86400,432000000);assert.equal(5000*86400*30,12960000000);
 const app=createApp(':memory:');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;try{const published=(await(await fetch(base+'/api/catalog')).json()).lessons;for(const [id] of pairs){const lesson=catalog.lessons.find(l=>l.id===id);assert.ok(published.find(l=>l.id===id).quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));const res=await fetch(base+'/api/lessons/'+id+'/quiz',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({revision:lesson.quiz.revision,answers:lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}))})});assert.equal(res.status,200);assert.equal((await res.json()).passed,true)}const backup=await(await fetch(base+'/api/backup')).json();for(const [id] of pairs)assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===id))}finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});

test('every worked example resolves to the right published case and no generic lesson is mapped',()=>{
 const pairs=[['sd-worked-example','short-links'],['sd-worked-notifications','notification-worker'],['sd-worked-inventory','inventory-orders'],['sd-worked-media','media-upload'],['sd-worked-tasks','tenant-task-api'],['sd-worked-rate-limit','rate-limits'],['sd-worked-search','catalog-search'],['sd-worked-chat','private-chat']];
 for(const [lessonId,caseId] of pairs){assert.ok(catalog.lessons.some(l=>l.id===lessonId&&l.module==='system-design'));assert.ok(cases.cases.some(c=>c.id===caseId));assert.equal(designCaseForLesson(lessonId),caseId)}assert.equal(designCaseForLesson('sd-capacity'),null);assert.equal(designCaseForLesson('toString'),null);
});
test('deepened foundations include explicit scenarios and consistent quantitative examples',()=>{
 const expected={
  'sd-capacity':['Одновременная работа и время ответа','Трафик по сети'],
  'sd-consistency':['Неопределённый результат и конкурентные повторы','Что не покрывает локальная транзакция'],
  'sd-cache':['Гонка заполнения и инвалидирования','Расчёт нагрузки и холодный кеш'],
  'sd-queues':['Операция и подтверждение сообщения','Внешний эффект и дедупликация'],
  'sd-resilience':['Бюджет времени и усиление повторов','Пример SLO и бюджета ошибок'],
  'sd-security':['Модель угроз для конкретного сценария','Жизненный цикл данных']
 };
 for(const [id,headings] of Object.entries(expected)){const lesson=catalog.lessons.find(l=>l.id===id);for(const text of headings)assert.ok(lesson.content.blocks.some(b=>b.type==='heading'&&b.text===text),`${id}: ${text}`);assert.ok(lesson.content.blocks.filter(b=>b.type==='paragraph').length>=8)}
 const text=id=>catalog.lessons.find(l=>l.id===id).content.blocks.flatMap(b=>b.parts||[]).map(p=>p.text).join(' ');assert.match(text('sd-capacity'),/819,2 Мбит\/с/);assert.match(text('sd-cache'),/около 1 000 чтений\/с/);assert.match(text('sd-queues'),/около 40 секунд/);assert.match(text('sd-resilience'),/27 попыток/);assert.match(text('sd-resilience'),/1 000 неуспешных запросов/);
 assert.equal(100*0.2,20);assert.equal(200*3,600);assert.equal(2000*50*1024*8/1e6,819.2);assert.ok(Math.abs(1000*(1-0.9)-100)<1e-9);assert.equal(1000/100,10);assert.equal((120000/(5000-2000)),40);assert.equal(3**3,27);assert.ok(Math.abs(1000000*(1-0.999)-1000)<1e-9);
});
