import {validLessonId} from './lesson-id.js';
import {validLessonAssetPath} from './lesson-assets.js';
// Versioned, data-only lesson blocks. No raw HTML, remote URLs, or executable content.
export function validateLessonContent(content,lessonIds){
 const errors=[];
 const record=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
 const text=(v,max=12000)=>typeof v==='string'&&v.isWellFormed()&&v.trim().length>0&&v.length<=max&&!v.includes('\0');
 const fields=(obj,required,optional=[])=>required.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).every(k=>required.includes(k)||optional.includes(k));
 if(!record(content)||!fields(content,['version','blocks'])||content.version!==1||!Array.isArray(content.blocks)||content.blocks.length<1||content.blocks.length>100)return ['Некорректный формат блоков урока'];
 const add=i=>errors.push(`Блок ${i+1}: некорректные данные`);
 for(let i=0;i<content.blocks.length;i++){
  const b=content.blocks[i];if(!record(b)||typeof b.type!=='string'){add(i);continue}
  let valid=false;
  switch(b.type){
   case 'heading':valid=fields(b,['type','level','text'])&&[2,3].includes(b.level)&&text(b.text,300);break;
   case 'paragraph':valid=fields(b,['type','parts'])&&Array.isArray(b.parts)&&b.parts.length>0&&b.parts.length<=100&&b.parts.every(p=>record(p)&&fields(p,['type','text'])&&['text','code','strong'].includes(p.type)&&typeof p.text==='string'&&p.text.isWellFormed()&&p.text.length>0&&p.text.length<=12000&&!p.text.includes('\0'))&&b.parts.map(p=>p.text).join('').trim().length>0;break;
   case 'code':valid=fields(b,['type','language','text'])&&['go','sql','json','yaml','shell','text'].includes(b.language)&&text(b.text,30000);break;
   case 'list':valid=fields(b,['type','ordered','items'])&&typeof b.ordered==='boolean'&&Array.isArray(b.items)&&b.items.length>0&&b.items.length<=50&&b.items.every(x=>text(x,2000));break;
   case 'callout':valid=fields(b,['type','kind','title','text'])&&['note','warning'].includes(b.kind)&&text(b.title,300)&&text(b.text,12000);break;
   case 'table':valid=fields(b,['type','headers','rows'])&&Array.isArray(b.headers)&&b.headers.length>0&&b.headers.length<=10&&b.headers.every(x=>text(x,500))&&Array.isArray(b.rows)&&b.rows.length>0&&b.rows.length<=50&&b.rows.every(r=>Array.isArray(r)&&r.length===b.headers.length&&r.every(x=>typeof x==='string'&&x.isWellFormed()&&x.length<=2000&&!x.includes('\0')));break;
   case 'image':valid=fields(b,['type','asset','alt','caption'])&&validLessonAssetPath(b.asset)&&text(b.alt,500)&&typeof b.caption==='string'&&b.caption.isWellFormed()&&b.caption.length<=500&&!b.caption.includes('\0');break;
   case 'lessonLink':valid=fields(b,['type','lesson','text'])&&validLessonId(b.lesson)&&text(b.text,300)&&(!lessonIds||lessonIds.has(b.lesson));break;
  }
  if(!valid)add(i);
 }
 if(JSON.stringify(content).length>200000)errors.push('Содержимое урока превышает лимит');
 return errors;
}
