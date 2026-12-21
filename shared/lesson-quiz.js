export const MAX_QUIZ_SNAPSHOT_BYTES = 256 * 1024;
// Data-only definition of a lesson quiz. Change revision when its meaning or scoring changes.
export function validateLessonQuiz(quiz){
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const keys=(x,allowed)=>Object.keys(x).length===allowed.length&&allowed.every(k=>Object.hasOwn(x,k));
 const text=(v,max)=>typeof v==='string'&&v.isWellFormed()&&v.trim().length>0&&v.length<=max&&!v.includes('\0');
 if(!obj(quiz)||!keys(quiz,['version','revision','passPercent','questions'])||quiz.version!==1||!Number.isSafeInteger(quiz.revision)||quiz.revision<1||!Number.isInteger(quiz.passPercent)||quiz.passPercent<1||quiz.passPercent>100||!Array.isArray(quiz.questions)||quiz.questions.length<1||quiz.questions.length>50)return 'Некорректные параметры мини-теста';
 const ids=new Set();for(const q of quiz.questions){
  if(!obj(q)||!keys(q,['id','prompt','options','answer','explanation'])||typeof q.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(q.id)||ids.has(q.id)||!text(q.prompt,2000)||!Array.isArray(q.options)||q.options.length<2||q.options.length>10||q.options.some(v=>!text(v,1000))||new Set(q.options).size!==q.options.length||!Number.isInteger(q.answer)||q.answer<0||q.answer>=q.options.length||!text(q.explanation,5000))return 'Некорректный вопрос мини-теста';ids.add(q.id);
 }
 if(JSON.stringify(quiz).length>200000)return 'Мини-тест превышает ограничение размера';return null;
}
export function publicLessonQuiz(quiz){return {version:quiz.version,revision:quiz.revision,passPercent:quiz.passPercent,questions:quiz.questions.map(({id,prompt,options})=>({id,prompt,options}))}}
export function gradeLessonQuiz(quiz,body){
 if(body?.revision!==quiz.revision)return {status:409,error:'Мини-тест изменился. Обновите страницу перед проверкой.'};
 if(!Array.isArray(body.answers)||body.answers.length!==quiz.questions.length||body.answers.some((a,i)=>!a||typeof a!=='object'||Array.isArray(a)||a.id!==quiz.questions[i].id||!Number.isInteger(a.answer)||a.answer<0||a.answer>=quiz.questions[i].options.length))return {status:400,error:'Ответьте на каждый вопрос в указанном порядке.'};
 const results=quiz.questions.map((q,i)=>({id:q.id,correct:body.answers[i].answer===q.answer,explanation:q.explanation}));const correct=results.filter(r=>r.correct).length,total=results.length;return {status:200,result:{revision:quiz.revision,correct,total,passPercent:quiz.passPercent,passed:correct*100>=quiz.passPercent*total,results}};
}

// All valid answer indexes are one decimal digit (at most ten choices).
// Validate separately from the historical snapshot schema so older backups remain readable.
export function quizSnapshotFits(quiz){
 if(validateLessonQuiz(quiz))return false;
 const answers=quiz.questions.map(q=>({id:q.id,answer:0}));
 return new TextEncoder().encode(JSON.stringify({quiz,answers})).byteLength<=MAX_QUIZ_SNAPSHOT_BYTES;
}
