import {readFileSync} from 'node:fs';
import {validateExerciseRegistry} from '../server/exercise-registry.js';
import {validateDesignCases,defaultDesignCases} from '../server/design-cases.js';
import {validateSqlAssignments,defaultSqlAssignments} from '../server/sql-assignments.js';
import {validateProjectAssignments,defaultAssignments} from '../server/project-assignments.js';
import {validateExams} from '../server/exams.js';
import {fileURLToPath} from 'node:url';

export function validateCatalog(c) {
  const errors=[];
  if(!Number.isInteger(c.version)||c.version<1) errors.push('Некорректная версия каталога');
  if(!Array.isArray(c.modules)||!Array.isArray(c.lessons)) return ['Каталог должен содержать массивы modules и lessons'];
  const unique=(items,kind)=>{const ids=new Set();for(const item of items){if(!/^[a-z0-9-]+$/.test(item.id||'')) errors.push(`${kind}: некорректный ID ${item.id}`);if(ids.has(item.id)) errors.push(`${kind}: повтор ID ${item.id}`);ids.add(item.id)}return ids};
  const modules=unique(c.modules,'Модуль'), lessons=unique(c.lessons,'Урок');
  const references=new Map();
  for(const m of c.modules) {
    for(const key of ['title','number','description','level'])if(typeof m[key]!=='string'||!m[key].trim()) errors.push(`${m.id}: пустое поле ${key}`);
    if(!Array.isArray(m.lessons)||!m.lessons.length){errors.push(`${m.id}: нет глав`);continue}
    for(const id of m.lessons){if(!lessons.has(id))errors.push(`${m.id}: глава ${id} отсутствует`);references.set(id,(references.get(id)||0)+1);const l=c.lessons.find(x=>x.id===id);if(l && l.module!==m.id)errors.push(`${id}: неверный модуль`)}
  }
  const exerciseIds=new Set();
  for(const l of c.lessons){
    for(const key of ['title','number','summary','theory','example','backend','mistake'])if(typeof l[key]!=='string'||!l[key].trim())errors.push(`${l.id}: пустое поле ${key}`);
    if(!modules.has(l.module)||references.get(l.id)!==1)errors.push(`${l.id}: глава должна входить ровно в один модуль`);
    if(!Number.isFinite(l.minutes)||l.minutes<=0)errors.push(`${l.id}: неверная продолжительность`);
    if(!Array.isArray(l.goals)||!l.goals.length||l.goals.some(x=>typeof x!=='string'||!x.trim()))errors.push(`${l.id}: нет целей`);
    const q=l.question;
    if(!q||typeof q.prompt!=='string'||!q.prompt.trim()||!Array.isArray(q.options)||q.options.length<2||q.options.some(x=>typeof x!=='string'||!x.trim())||new Set(q.options).size!==q.options.length||!Number.isInteger(q.answer)||q.answer<0||q.answer>=q.options.length||typeof q.explanation!=='string'||!q.explanation.trim())errors.push(`${l.id}: некорректный вопрос`);
    if(l.exercise){const e=l.exercise;if(!/^[a-z0-9-]{1,80}$/.test(e.id||'')||e.id==='playground'||exerciseIds.has(e.id))errors.push(`${l.id}: некорректный или повторный ID упражнения`);exerciseIds.add(e.id);for(const key of ['title','difficulty','description','starter','hint','solution','tests'])if(typeof e[key]!=='string'||!e[key].trim())errors.push(`${l.id}: в упражнении отсутствует ${key}`)}
  }
  return errors;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
  const exams=JSON.parse(readFileSync(new URL('../content/exams.json',import.meta.url),'utf8'));
  const errors=[...validateCatalog(catalog),...validateExams(exams,catalog),...validateExerciseRegistry(catalog),...validateProjectAssignments(defaultAssignments),...validateSqlAssignments(defaultSqlAssignments),...validateDesignCases(defaultDesignCases)];
  if(errors.length){console.error(errors.join('\n'));process.exitCode=1}else console.log(`Каталог: ${catalog.modules.length} модулей, ${catalog.lessons.length} вводных глав, ${exams.exams.length} пробных проверок, ${defaultAssignments.assignments.length} проектных заданий, ${defaultSqlAssignments.assignments.length} SQL-заданий, ${defaultDesignCases.cases.length} кейсов System Design. Структурная проверка пройдена; педагогическая полнота и корректность кода не проверяются.`);
}
