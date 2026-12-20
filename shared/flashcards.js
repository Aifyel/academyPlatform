export const MAX_FLASHCARDS=1000,MAX_FLASHCARD_EVENTS=10000;
export const FLASHCARD_INTERVALS=[1,3,7,14,30,60,90];
export const validFlashcardId=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const text=(x,max)=>typeof x==='string'&&x.length<=max&&x.isWellFormed()&&!!x.trim();
const stamp=x=>typeof x==='string'&&x.length<=40&&Number.isFinite(Date.parse(x));
const stage=x=>Number.isInteger(x)&&x>=-1&&x<FLASHCARD_INTERVALS.length;
export function validFlashcardFields(front,back,lesson){return text(front,2000)&&text(back,4000)&&(lesson===null||(typeof lesson==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(lesson)))}
export function validFlashcard(row){return !!row&&validFlashcardId(row.id)&&validFlashcardFields(row.front,row.back,row.lesson)&&stamp(row.due)&&stage(row.interval_index)&&Number.isSafeInteger(row.version)&&row.version>=1&&stamp(row.created)&&stamp(row.updated)}
export function validFlashcardEvent(row){return !!row&&validFlashcardId(row.id)&&validFlashcardId(row.card_id)&&text(row.front,2000)&&['remembered','forgot','postpone1','postpone7','reset'].includes(row.action)&&stamp(row.due_before)&&stamp(row.due_after)&&stage(row.interval_before)&&stage(row.interval_after)&&Number.isSafeInteger(row.card_version)&&row.card_version>=2&&stamp(row.created)}
export function scheduleFlashcard(row,action,current){
 if(!validFlashcard(row)||!['remembered','forgot','postpone1','postpone7','reset'].includes(action)||!Number.isFinite(current))return null;
 const old=Date.parse(row.due);if(['remembered','forgot'].includes(action)&&old>current)return null;
 let index=row.interval_index,when;
 if(action==='remembered'){index=Math.min(index+1,FLASHCARD_INTERVALS.length-1);when=current+FLASHCARD_INTERVALS[index]*86400000}
 else if(action==='forgot'){index=0;when=current+86400000}
 else if(action==='reset'){index=-1;when=current}
 else when=Math.max(current,old)+(action==='postpone1'?1:7)*86400000;
 if(!Number.isFinite(when)||when>253402300799999||when<0)return null;
 return {due:new Date(when).toISOString(),interval_index:index};
}
