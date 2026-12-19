import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateCatalog} from '../scripts/validate-content.js';
const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
test('catalogue passes structural validation',()=>assert.deepEqual(validateCatalog(catalog),[]));
test('validator rejects broken links, duplicate IDs and invalid answers',()=>{
 const broken=structuredClone(catalog);broken.modules[0].lessons.push('missing');broken.lessons[1].id=broken.lessons[0].id;broken.lessons[0].question.answer=999;
 const errors=validateCatalog(broken);assert.ok(errors.some(e=>e.includes('повтор ID')));assert.ok(errors.some(e=>e.includes('отсутствует')));assert.ok(errors.some(e=>e.includes('некорректный вопрос')));
});
