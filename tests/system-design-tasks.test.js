import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {systemDesignTaskForLesson,validateSystemDesignTasks,evaluateSystemDesignTask} from '../shared/system-design-tasks.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const sdLessons=catalog.lessons.filter(l=>l.module==='system-design');
const passingState=task=>({
 components:Object.fromEntries(task.required.map(key=>[key,true])),
 edges:task.edges.map(([from,to])=>({from,to})),
 rationale:'Обоснование решения для задания главы и компромиссов выбранной схемы.',
 checks:Object.fromEntries(task.checks.map(check=>[check.id,true])),
 decisions:Object.fromEntries((task.decisions||[]).map(item=>[item.id,item.options.find(option=>option.correct).id])),
 model:{...task.calculation?.model}
});
test('every system design chapter has an embedded building task',()=>{
 assert.equal(sdLessons.length,24);
 assert.deepEqual(validateSystemDesignTasks(catalog.lessons),[]);
 for(const lesson of sdLessons){
  const task=systemDesignTaskForLesson(lesson.id);
  assert.ok(task,lesson.id);
  assert.ok(task.components.length>=6,lesson.id);
  assert.ok(task.checks.length>=3,lesson.id);
  assert.equal(evaluateSystemDesignTask(task,passingState(task)).passed,true,lesson.id);
 }
});
test('builder evaluation rejects missing links, forbidden bypasses and wrong calculations',()=>{
 const capacity=systemDesignTaskForLesson('sd-capacity');
 const incomplete=evaluateSystemDesignTask(capacity,{components:{client:true}});
 assert.equal(incomplete.passed,false);
 assert.ok(incomplete.issues.some(i=>i.id==='node:lb'));
 assert.ok(incomplete.issues.some(i=>i.id.startsWith('edge:')));
 const api=systemDesignTaskForLesson('sd-api');
 const bypass=passingState(api);bypass.edges.push({from:'client',to:'db'});
 assert.equal(evaluateSystemDesignTask(api,bypass).passed,false);
 assert.ok(evaluateSystemDesignTask(api,bypass).issues.some(i=>i.id==='forbidden-edge:client→db'));
 const wrongDecision=passingState(capacity);
 const decisionItem=capacity.decisions[0];
 wrongDecision.decisions[decisionItem.id]=decisionItem.options.find(option=>!option.correct).id;
 assert.ok(evaluateSystemDesignTask(capacity,wrongDecision).issues.some(i=>i.id==='decision:'+decisionItem.id));
 const media=systemDesignTaskForLesson('sd-worked-media');
 const wrong=passingState(media);wrong.model={...wrong.model,recordSize:1024};
 const wrongResult=evaluateSystemDesignTask(media,wrong);
 assert.equal(wrongResult.passed,false);
 assert.ok(wrongResult.issues.some(i=>i.id==='calculation:storage'));
});
