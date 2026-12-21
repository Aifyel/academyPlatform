import {lessonExercises} from '../shared/lesson-exercises.js';
// A transparent heuristic, not an assessment of professional competence.
export function buildDailyPlan(catalog,state,minutes=30,now=new Date()){
 const budget=Number(minutes);if(!Number.isInteger(budget)||budget<5||budget>240)return [];
 const byId=new Map(catalog.lessons.map(l=>[l.id,l]));
 const lessons=catalog.modules.flatMap(m=>m.lessons.map(id=>byId.get(id)).filter(Boolean));
 const completed=new Set((state.progress||[]).filter(p=>p.completed).map(p=>p.lesson));
 const next=lessons.find(l=>!completed.has(l.id));
 const remaining={value:budget};const items=[];
 const add=(item)=>{if(item.minutes<=remaining.value){items.push(item);remaining.value-=item.minutes;return true}return false};
 // Reserve time for the next chapter, including a partial study session for longer chapters.
 const reserve=next?(next.minutes<=budget?next.minutes:Math.max(5,Math.ceil(budget*0.6))):0;
 let reviewBudget=Math.min(Math.floor(budget*.4/5)*5,Math.max(0,budget-reserve));
 const due=(state.reviews||[]).filter(r=>byId.has(r.lesson)&&Number.isFinite(Date.parse(r.due))&&new Date(r.due)<=now).sort((a,b)=>a.due.localeCompare(b.due));
 for(const review of due){if(reviewBudget<5)break;const lesson=byId.get(review.lesson);if(add({id:'review-'+lesson.id,kind:'review',lesson:lesson.id,title:'Повторить: '+lesson.title,minutes:5})){reviewBudget-=5}}
 const solved=new Set((state.solved||[]).map(s=>s.exercise));
 const draft=lessons.find(l=>lessonExercises(l).some(e=>(state.drafts||[]).some(d=>d.exercise===e.id&&d.code.trim()&&d.code!==e.starter)&&!solved.has(e.id)));
 if(draft && remaining.value-15>=reserve)add({id:'practice-'+draft.id,kind:'practice',lesson:draft.id,title:'Продолжить практику: '+draft.title,minutes:15});
 let added=0;
 for(const l of lessons){if(completed.has(l.id)||added>=2)continue;if(remaining.value<5)break;const studyMinutes=Math.min(l.minutes,remaining.value);if(add({id:'lesson-'+l.id,kind:'lesson',lesson:l.id,title:(studyMinutes<l.minutes?'Изучить часть: ':'Изучить: ')+l.title,minutes:studyMinutes})){added++;if(studyMinutes<l.minutes)break}else break}
 for(const p of state.progress||[]){if(p.completed&&!p.quiz_passed&&byId.has(p.lesson)){const l=byId.get(p.lesson);add({id:'quiz-'+l.id,kind:'quiz',lesson:l.id,title:'Мини-тест: '+l.title,minutes:5});break}}
 // Use remaining time for overdue reviews.
 for(const review of due){const id='review-'+review.lesson;if(!items.some(x=>x.id===id)){const l=byId.get(review.lesson);if(!add({id,kind:'review',lesson:l.id,title:'Повторить: '+l.title,minutes:5}))break}}
 return items;
}
