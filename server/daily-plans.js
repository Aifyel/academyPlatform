import {lessonHasPractice} from '../shared/lesson-exercises.js';
const validKinds=new Set(['review','practice','lesson','quiz']);
export function validDate(date){
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
 const d=new Date(date+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===date;
}
export function validatePlan(date,minutes,items,catalog){
 if(!validDate(date))return 'Некорректная дата плана';
 if(!Number.isInteger(minutes)||minutes<5||minutes>240)return 'Укажите от 5 до 240 минут';
 if(!Array.isArray(items)||items.length>50)return 'В плане может быть не более 50 пунктов';
 const seen=new Set();let sum=0;
 for(const item of items){
  if(!item||typeof item!=='object'||!validKinds.has(item.kind)||typeof item.lesson!=='string'||item.id!==`${item.kind}-${item.lesson}`||seen.has(item.id)||!Number.isInteger(item.minutes)||item.minutes<1||item.minutes>240||typeof item.done!=='boolean')return 'Некорректный пункт плана';
  const lesson=catalog.lessons.find(l=>l.id===item.lesson);
  if(!lesson||(item.kind==='practice'&&!lessonHasPractice(lesson)))return 'Урок или практика в плане не найдены';
  seen.add(item.id);sum+=item.minutes;
 }
 if(sum>minutes)return 'Суммарное время пунктов превышает время плана';
 return null;
}
