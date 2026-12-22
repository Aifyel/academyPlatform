import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TRACKS,TRACK_IDS,trackOfModule} from '../shared/tracks.js';
import {interviewTaskForLesson} from '../shared/interview-tasks.js';
import {lessonExercises,lessonHasPractice} from '../shared/lesson-exercises.js';

const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));

test('catalog modules are split into five valid learning tracks',()=>{
 assert.deepEqual(TRACKS.map(t=>t.id),['go','sql','system-design','interviews','algorithms']);
 for(const m of catalog.modules)assert.ok(TRACK_IDS.has(m.track),m.id+': track');
 const byTrack={};
 for(const m of catalog.modules)(byTrack[m.track]??=[]).push(m.id);
 for(const t of TRACKS)assert.ok(byTrack[t.id]?.length,t.id+' must have modules');
 assert.deepEqual(byTrack.sql,['postgresql']);
 assert.deepEqual(byTrack['system-design'],['system-design']);
 assert.ok(byTrack.interviews.includes('interviews'));
 assert.ok(byTrack.algorithms.includes('algorithms'));
 assert.ok(byTrack.go.includes('basics')&&byTrack.go.includes('concurrency')&&byTrack.go.includes('http'));
});

test('trackOfModule falls back to known module ids without a track field',()=>{
 assert.equal(trackOfModule({id:'postgresql'}),'sql');
 assert.equal(trackOfModule({id:'system-design'}),'system-design');
 assert.equal(trackOfModule({id:'basics'}),'go');
 assert.equal(trackOfModule({id:'algorithms',track:'algorithms'}),'algorithms');
});

test('interview lessons ship rehearsal tasks and algorithms lessons ship Go exercises',()=>{
 const interviews=catalog.lessons.filter(l=>l.module==='interviews');
 const algorithms=catalog.lessons.filter(l=>l.module==='algorithms');
 assert.equal(interviews.length,8);
 assert.equal(algorithms.length,10);
 for(const l of interviews){
  const task=interviewTaskForLesson(l.id);
  assert.ok(task,l.id+': rehearsal task');
  assert.ok(task.prompt.trim()&&task.steps.length>=3&&task.criteria.length>=3,l.id);
  assert.equal(lessonHasPractice(l),true,l.id);
 }
 let exerciseCount=0;
 for(const l of algorithms){
  const exercises=lessonExercises(l);
  assert.ok(exercises.length>=2,l.id+': at least two exercises');
  assert.equal(lessonHasPractice(l),true,l.id);
  exerciseCount+=exercises.length;
 }
 assert.equal(exerciseCount,20);
});
