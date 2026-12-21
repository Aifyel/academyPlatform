import test from 'node:test';
import {lessonExercises} from '../shared/lesson-exercises.js';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {gradeLessonQuiz} from '../shared/lesson-quiz.js';
import {loadExercise} from '../server/exercise-registry.js';
import {validateCatalog} from '../scripts/validate-content.js';
import {createApp} from '../server/app.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const lesson=catalog.lessons.find(l=>l.id==='go-parameterized-queries');
const goCode=lesson.content.blocks.filter(b=>b.type==='code'&&b.language==='go').map(b=>b.text);
const chapterGo=goCode.find(t=>t.includes('func BuildUsersQuery'));

test('parameterized queries lesson is linked, validates, registers practice and grades only correct answers',()=>{
 assert.ok(catalog.modules.find(m=>m.id==='go-database').lessons.includes('go-parameterized-queries'));
 assert.deepEqual(catalog.modules.find(m=>m.id==='go-database').lessons,['go-database-sql','go-database-transactions','go-parameterized-queries']);
 assert.deepEqual(validateCatalog(catalog),[]);
 const e=lessonExercises(lesson)[0],registry=loadExercise(e.id,catalog);
 assert.equal(e.id,'build-name-query');assert.equal(e.tests,registry.open);
 assert.deepEqual(registry.openTests,['TestBuildNameQueryExamples']);
 assert.deepEqual(registry.hiddenTests,['TestBuildNameQueryValidation','TestBuildNameQueryInjection']);
 assert.ok(chapterGo);
 assert.match(lesson.title,/SQL-инъекций/);assert.match(lesson.content.blocks.map(b=>JSON.stringify(b)).join(''),/инъекц/);
 const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,true);
 answers.forEach(a=>{a.answer=(a.answer+1)%3});
 assert.equal(gradeLessonQuiz(lesson.quiz,{revision:lesson.quiz.revision,answers}).result.passed,false);
});

const runGo=(files)=>{const dir=mkdtempSync(join(tmpdir(),'academy-param-'));try{
 writeFileSync(join(dir,'go.mod'),'module academy.local/solution\n\ngo 1.26\n');
 for(const [name,text] of Object.entries(files))writeFileSync(join(dir,name),text);
 return spawnSync(process.env.ACADEMY_TEST_GO,['test','-race','-count=3','./...'],{cwd:dir,encoding:'utf8',timeout:120000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
 }finally{rmSync(dir,{recursive:true,force:true})}};

test('trusted exercise solution passes open and hidden tests; concatenation implementation is rejected',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const registry=loadExercise(lessonExercises(lesson)[0].id,catalog);
 const good=runGo({'solution.go':lessonExercises(lesson)[0].solution,'open_test.go':registry.open,'hidden_test.go':registry.hidden});
 assert.equal(good.status,0,`${good.error||''}\n${good.stdout}\n${good.stderr}`);
 const wrong=`package solution
import ("errors";"fmt")
var ErrInvalidSort = errors.New("invalid sort key")
var ErrInvalidLimit = errors.New("invalid limit")
func BuildNameQuery(name string, sortBy string, limit int) (string, []any, error) {
\treturn fmt.Sprintf("SELECT id, name FROM users WHERE name = '%s' ORDER BY %s ASC LIMIT %d", name, sortBy, limit), []any{name, limit}, nil
}
`;
 const bad=runGo({'solution.go':wrong,'open_test.go':registry.open,'hidden_test.go':registry.hidden});
 assert.notEqual(bad.status,0,'unsafe concatenation must be rejected');
});

test('trusted chapter example builds parameterized queries and rejects bad sort keys',{skip:!process.env.ACADEMY_TEST_GO},()=>{
 const chapterTest=`package store
import ("errors";"strings";"testing")
func TestBuildUsersQuery(t *testing.T) {
 q,args,err:=BuildUsersQuery("Ada","name")
 if err!=nil||q!="SELECT id, name FROM users WHERE name = $1 ORDER BY name ASC, id ASC"||len(args)!=1||args[0]!="Ada" { t.Fatalf("%q %#v %v",q,args,err) }
 attack:="x'; DROP TABLE users; --"
 q,args,err=BuildUsersQuery(attack,"id")
 if err!=nil||strings.Contains(q,attack)||args[0]!=attack { t.Fatalf("%q %#v %v",q,args,err) }
 q,args,err=BuildUsersQuery("Ada","name; DROP TABLE users")
 if q!=""||args!=nil||!errors.Is(err,ErrInvalidSort) { t.Fatalf("%q %#v %v",q,args,err) }
}
`;
 const result=runGo({'store.go':chapterGo,'store_test.go':chapterTest});
 assert.equal(result.status,0,`${result.error||''}\n${result.stdout}\n${result.stderr}`);
});

test('new lesson exposes no answers and persists quiz and exercise draft through backup',async()=>{
 const app=createApp(':memory:');
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const req=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:body?{'content-type':'application/json',origin:base}:{},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,`${path}: ${r.status}`);return r.json()};
 try{
  const published=(await req('/api/catalog')).lessons.find(l=>l.id===lesson.id);
  assert.ok(published);assert.equal(lessonExercises(published)[0].solution,undefined);
  assert.ok(published.quiz.questions.every(q=>!('answer' in q)&&!('explanation' in q)));
  const answers=lesson.quiz.questions.map(q=>({id:q.id,answer:q.answer}));
  const quizResult=await req(`/api/lessons/${lesson.id}/quiz`,'POST',{revision:lesson.quiz.revision,answers});
  assert.equal(quizResult.passed,true);
  await req('/api/drafts/build-name-query','PUT',{code:'package solution',version:0});
  const backup=await req('/api/backup');
  assert.ok(backup.data.lesson_quiz_passes.some(p=>p.lesson===lesson.id));
  assert.ok(backup.data.drafts.some(d=>lessonExercises(d)[0]==='build-name-query'));
  await req('/api/backup/import','POST',backup);
  const state=await req('/api/state');
  assert.equal(state.progress.find(p=>p.lesson===lesson.id).quiz_passed,1);
  assert.equal(state.drafts.find(d=>lessonExercises(d)[0]==='build-name-query').code,'package solution');
 }finally{await new Promise(r=>app.server.close(r));await app.closeLabs();app.db.close()}
});
