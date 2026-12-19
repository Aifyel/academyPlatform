import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDailyPlan} from '../src/planner.js';
const catalog={modules:[{lessons:['a','b']}],lessons:[{id:'a',title:'A',minutes:15,exercise:{id:'x',title:'X',starter:'start'}},{id:'b',title:'B',minutes:20}]};
const now=new Date('2026-01-10T00:00:00Z');
test('reserves time for progress while scheduling overdue reviews',()=>{const state={progress:[],reviews:[{lesson:'a',due:'2026-01-01'},{lesson:'b',due:'2026-02-01'}],drafts:[]};const plan=buildDailyPlan(catalog,state,30,now);assert.ok(plan.some(i=>i.id==='review-a'));assert.ok(plan.some(i=>i.id==='lesson-a'));assert.ok(!plan.some(i=>i.id==='review-b'));assert.ok(plan.reduce((s,i)=>s+i.minutes,0)<=30)});
test('prioritizes a saved unsolved draft when budget permits and respects module order',()=>{const plan=buildDailyPlan(catalog,{progress:[],reviews:[],drafts:[{exercise:'x',code:'partial'}],solved:[]},45,now);assert.equal(plan[0].kind,'practice');assert.equal(plan[1].lesson,'a');assert.ok(plan.reduce((s,i)=>s+i.minutes,0)<=45)});
test('does not schedule completed lessons and handles invalid time',()=>{const state={progress:[{lesson:'a',completed:1,quiz_passed:0},{lesson:'b',completed:1,quiz_passed:1}],reviews:[]};assert.equal(buildDailyPlan(catalog,state,15,now)[0].kind,'quiz');assert.deepEqual(buildDailyPlan(catalog,state,0,now),[])});
