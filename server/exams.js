// Exam definitions stay on the server; changing any question requires a revision bump.
export function validateExams(bank,catalog){
 const errors=[];const text=x=>typeof x==='string'&&x.trim().length>0;const id=x=>typeof x==='string'&&/^[a-z0-9-]{1,80}$/.test(x);
 if(!bank||!Number.isSafeInteger(bank.version)||bank.version<1||!Array.isArray(bank.exams))return ['Некорректный банк экзаменов'];
 const examIds=new Set(),lessonIds=new Set(catalog.lessons.map(l=>l.id));
 for(const exam of bank.exams){
  if(!exam||!id(exam.id)||examIds.has(exam.id)){errors.push('Некорректный или повторный ID экзамена');continue}examIds.add(exam.id);
  if(!Number.isSafeInteger(exam.revision)||exam.revision<1||!text(exam.title)||!text(exam.description)||!Number.isInteger(exam.passPercent)||exam.passPercent<1||exam.passPercent>100||!Array.isArray(exam.questions)||exam.questions.length<1||exam.questions.length>100){errors.push(`${exam.id}: некорректные параметры`);continue}
  const ids=new Set();for(const q of exam.questions){
   const duplicate=!!q&&ids.has(q.id);if(q&&id(q.id))ids.add(q.id);
   if(!q||!id(q.id)||duplicate||!lessonIds.has(q.lesson)||!text(q.prompt)||!Array.isArray(q.options)||q.options.length<2||q.options.length>10||q.options.some(x=>!text(x))||new Set(q.options).size!==q.options.length||!Number.isInteger(q.answer)||q.answer<0||q.answer>=q.options.length||!text(q.explanation)){errors.push(`${exam.id}: некорректный вопрос`);continue}
  }
 }
 return errors;
}
export const publicExam=exam=>({id:exam.id,revision:exam.revision,title:exam.title,description:exam.description,passPercent:exam.passPercent,questions:exam.questions.map(({id,lesson,prompt,options})=>({id,lesson,prompt,options}))});
export function gradeExam(exam,body){
 if(body?.revision!==exam.revision)return {status:409,error:'Набор вопросов изменился. Начните проверку заново.'};
 if(!Array.isArray(body.answers)||body.answers.length!==exam.questions.length||body.answers.some((a,i)=>!a||a.id!==exam.questions[i].id||!Number.isInteger(a.answer)||a.answer<0||a.answer>=exam.questions[i].options.length))return {status:400,error:'Ответьте на каждый вопрос в указанном порядке.'};
 const results=exam.questions.map((q,i)=>({id:q.id,lesson:q.lesson,correct:q.answer===body.answers[i].answer,explanation:q.explanation}));
 const correct=results.filter(r=>r.correct).length,total=results.length;
 return {status:200,result:{correct,total,passPercent:exam.passPercent,passed:correct*100>=exam.passPercent*total,results}};
}
