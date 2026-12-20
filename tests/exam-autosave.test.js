import test from 'node:test';
import assert from 'node:assert/strict';
import {createExamAutosave} from '../src/examAutosave.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const initial=()=>({id:'s',version:1,status:'active',answers:[null,null]});
test('autosave coalesces rapid edits and serializes newer changes behind a pending write',async()=>{
 const pending=[],sent=[];let state;
 const q=createExamAutosave({initial:initial(),onChange:s=>state=s,write:payload=>{sent.push(payload);const d=deferred();pending.push(d);return d.promise}});
 q.edit(0,0);q.edit(1,1);await tick();assert.equal(sent.length,1);assert.deepEqual(sent[0].answers,[0,1]);
 q.edit(0,2);assert.equal(state.dirty,true);assert.equal(sent.length,1);
 pending[0].resolve({id:'s',version:2,status:'active',answers:[0,1]});await tick();assert.equal(sent.length,2);assert.equal(sent[1].version,2);assert.deepEqual(sent[1].answers,[2,1]);
 pending[1].resolve({id:'s',version:3,status:'active',answers:[2,1]});await tick();assert.equal(state.dirty,false);assert.equal(state.saving,false);assert.equal(state.session.version,3);
});
test('failure keeps all local edits, blocks completion and permits retry',async()=>{
 const sent=[];let state,fail=true;
 const q=createExamAutosave({initial:initial(),onChange:s=>state=s,write:async payload=>{sent.push(payload);if(fail)throw new Error('conflict');return {id:'s',version:2,status:payload.finish?'completed':'active',answers:payload.answers}}});
 q.edit(0,1);q.edit(1,0);await tick();assert.equal(state.blocked,true);assert.deepEqual(state.answers,[1,0]);assert.equal(state.dirty,true);
 await q.finish();assert.equal(sent.length,1);q.edit(0,2);fail=false;q.retry();await tick();assert.deepEqual(sent[1].answers,[2,0]);assert.equal(state.dirty,false);assert.equal(state.session.version,2);
 await q.finish();assert.equal(sent[2].finish,true);assert.equal(sent[2].version,2);assert.equal(state.session.status,'completed');
});
test('finish cannot race pending save, duplicate finish or discard edits made during a write',async()=>{
 const sent=[],pending=[];let state;
 const q=createExamAutosave({initial:initial(),onChange:s=>state=s,write:payload=>{sent.push(payload);const d=deferred();pending.push(d);return d.promise}});
 q.edit(0,0);q.edit(1,1);await q.finish();await tick();assert.equal(sent.length,1);assert.equal(sent[0].finish,false);
 pending[0].resolve({id:'s',version:2,status:'active',answers:[0,1]});await tick();const first=q.finish();const second=q.finish();q.edit(0,2);assert.equal(sent.length,2);assert.equal(sent[1].finish,true);assert.deepEqual(state.answers,[0,1]);
 pending[1].resolve({id:'s',version:3,status:'completed',answers:[0,1],result:{correct:1}});await Promise.all([first,second]);assert.equal(state.session.status,'completed');assert.equal(state.finishing,false);
});
test('disposed queue does not issue follow-up writes after an in-flight response',async()=>{
 let calls=0;const d=deferred();const q=createExamAutosave({initial:initial(),onChange:()=>{},write:()=>{calls++;return d.promise}});
 q.edit(0,0);await tick();q.edit(1,1);q.dispose();d.resolve({id:'s',version:2,status:'active',answers:[0,null]});await tick();assert.equal(calls,1);
});
test('scheduled work stays visible if edits return to the saved answer',async()=>{
 let state,calls=0;const q=createExamAutosave({initial:{id:'s',version:1,status:'active',answers:[0]},onChange:s=>state=s,write:async()=>{calls++;throw new Error('unexpected')}});
 q.edit(0,1);q.edit(0,0);assert.equal(state.saving,true);assert.equal(state.dirty,false);await tick();assert.equal(calls,0);assert.equal(state.saving,false);assert.equal(q.state().saving,false);
});
