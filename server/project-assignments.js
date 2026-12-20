import {readFileSync,realpathSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const defaultRoot=fileURLToPath(new URL('../content/project-assignments/',import.meta.url));
export const defaultAssignments=JSON.parse(readFileSync(new URL('../content/project-assignments.json',import.meta.url),'utf8'));
const testName=s=>typeof s==='string'&&/^Test[A-Z0-9_][A-Za-z0-9_]{0,100}$/.test(s);
function bounded(root,name){const real=realpathSync(path.join(root,name));const rel=path.relative(root,real);if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)||!statSync(real).isFile()||statSync(real).size>200000)throw Error('Недопустимый файл тестов проекта');const bytes=readFileSync(real);if(bytes.length>200000)throw Error('Слишком большой файл тестов проекта');return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
export function validateProjectAssignments(catalog,root=defaultRoot){
 const errors=[];if(!catalog||catalog.version!==1||!Array.isArray(catalog.assignments)||catalog.assignments.length>1000)return ['Некорректный каталог проектных заданий'];
 const seen=new Set();for(const a of catalog.assignments){try{if(!a||typeof a.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(a.id)||seen.has(a.id))throw Error('Некорректный или повторный идентификатор');seen.add(a.id);if(['title','description'].some(k=>typeof a[k]!=='string'||!a[k].trim()||a[k].length>20000))throw Error('Некорректное описание');loadProjectAssignment(a.id,catalog,root)}catch(e){errors.push(`${a?.id||'?'}: ${e.message}`)}}return errors;
}
export function loadProjectAssignment(id,catalog=defaultAssignments,root=defaultRoot){
 if(typeof id!=='string'||!/^[a-z0-9-]{1,80}$/.test(id)||!Array.isArray(catalog?.assignments)||catalog.assignments.filter(a=>a.id===id).length!==1)throw Error('Задание не найдено');
 const base=realpathSync(root),dir=realpathSync(path.join(base,id)),rel=path.relative(base,dir);if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)||!statSync(dir).isDirectory())throw Error('Каталог задания недоступен');
 const manifest=JSON.parse(bounded(dir,'manifest.json'));if(manifest.version!==1||manifest.id!==id||!Array.isArray(manifest.tests)||manifest.tests.length<1||manifest.tests.length>100||!manifest.tests.every(testName)||new Set(manifest.tests).size!==manifest.tests.length)throw Error('Некорректный манифест проектного задания');
 const source=bounded(dir,'academy_check_test.go');if(!source.trim()||!manifest.tests.every(name=>new RegExp('\\bfunc\\s+'+name+'\\s*\\(').test(source)))throw Error('Тесты задания отсутствуют');
 return {source,tests:[...manifest.tests]};
}
