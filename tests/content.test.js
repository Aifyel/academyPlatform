import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateExams,gradeExam} from '../server/exams.js';
import {validateCatalog} from '../scripts/validate-content.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
test('catalogue passes structural validation',()=>assert.deepEqual(validateCatalog(catalog),[]));
test('validator rejects broken links, duplicate IDs and invalid answers',()=>{
 const broken=structuredClone(catalog);broken.modules[0].lessons.push('missing');broken.lessons[1].id=broken.lessons[0].id;broken.lessons[0].question.answer=999;
 const errors=validateCatalog(broken);assert.ok(errors.some(e=>e.includes('повтор ID')));assert.ok(errors.some(e=>e.includes('отсутствует')));assert.ok(errors.some(e=>e.includes('некорректный вопрос')));
});

test('exam bank validates links, unique questions and grading thresholds',()=>{
 const bank=JSON.parse(readFileSync(new URL('../content/exams.json',import.meta.url),'utf8'));assert.deepEqual(validateExams(bank,catalog),[]);const exam=bank.exams[0];
 const answers=exam.questions.map(q=>({id:q.id,answer:q.answer}));assert.equal(gradeExam(exam,{revision:exam.revision,answers}).result.passed,true);
 answers[0].answer=(answers[0].answer+1)%exam.questions[0].options.length;assert.equal(gradeExam(exam,{revision:exam.revision,answers}).result.passed,true);
 for(const i of [1,2,3]) answers[i].answer=(answers[i].answer+1)%exam.questions[i].options.length;assert.equal(gradeExam(exam,{revision:exam.revision,answers}).result.passed,false);
 const bad=structuredClone(bank);bad.exams[0].questions[1].id=bad.exams[0].questions[0].id;bad.exams[0].questions[0].lesson='missing';bad.exams[0].questions[2].answer=99;assert.ok(validateExams(bad,catalog).length>=3);
});

test('lesson identifiers are bounded consistently with history and internal links',()=>{
 for(const [id,valid] of [['x'.repeat(80),true],['x'.repeat(81),false]]){const c=structuredClone(catalog),old=c.lessons[0].id;c.lessons[0].id=id;for(const m of c.modules)m.lessons=m.lessons.map(x=>x===old?id:x);assert.equal(validateCatalog(c).some(e=>e.includes('ID главы')), !valid)}
});
