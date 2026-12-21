import {lessonExercises} from '../shared/lesson-exercises.js';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const defaultRoot=fileURLToPath(new URL('../content/exercises/',import.meta.url));
const validId=id=>typeof id==='string'&&/^[a-z0-9-]{1,80}$/.test(id)&&id!=='playground';
const inside=(root,child)=>{const relative=path.relative(root,child);return relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)};
function readBounded(root,file,max){
 const resolved=realpathSync(file);if(!inside(root,resolved)||!statSync(resolved).isFile())throw new Error('Файл выходит за каталог упражнения или не является файлом');
 if(statSync(resolved).size>max)throw new Error('Файл упражнения слишком большой');
 const contents=readFileSync(resolved);if(contents.length>max)throw new Error('Файл упражнения слишком большой');
 return new TextDecoder('utf-8',{fatal:true}).decode(contents);
}
// Only IDs explicitly in the catalog are considered; no request controls a path or command.
export function loadExercise(id,catalog,root=defaultRoot){
 if(!validId(id)||!Array.isArray(catalog?.lessons)||catalog.lessons.flatMap(lessonExercises).filter(e=>e?.id===id).length!==1)throw new Error('Упражнение отсутствует в каталоге или имеет некорректный идентификатор');
 const base=realpathSync(root),dir=realpathSync(path.join(base,id));
 if(!inside(base,dir)||!statSync(dir).isDirectory())throw new Error('Каталог упражнения недоступен');
 const manifest=JSON.parse(readBounded(dir,path.join(dir,'manifest.json'),20000));
 const validTests=items=>Array.isArray(items)&&items.length>0&&items.length<=100&&items.every(x=>typeof x==='string'&&/^Test[A-Z0-9_][A-Za-z0-9_]{0,100}$/.test(x));
 if(!manifest||manifest.version!==1||manifest.id!==id||!validTests(manifest.openTests)||!validTests(manifest.hiddenTests)||new Set([...manifest.openTests,...manifest.hiddenTests]).size!==manifest.openTests.length+manifest.hiddenTests.length)throw new Error('Некорректное описание тестов упражнения');
 const open=readBounded(dir,path.join(dir,'open_test.go'),200000),hidden=readBounded(dir,path.join(dir,'hidden_test.go'),200000);
 for(const [source,names] of [[open,manifest.openTests],[hidden,manifest.hiddenTests]]){
  if(!source.trim()||!names.every(name=>new RegExp('\\bfunc\\s+'+name+'\\s*\\(').test(source)))throw new Error('Указанные тесты не найдены в соответствующем файле');
 }
 return {open,hidden,openTests:[...manifest.openTests],hiddenTests:[...manifest.hiddenTests]};
}
export function validateExerciseRegistry(catalog,root=defaultRoot){
 const errors=[];for(const lesson of catalog.lessons||[]){for(const exercise of lessonExercises(lesson)){try{loadExercise(exercise?.id,catalog,root)}catch(e){errors.push(`${exercise?.id}: ${e.message}`)}}}return errors;
}
