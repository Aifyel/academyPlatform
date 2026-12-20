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
   if(!q||!id(q.id)||duplicate||!id(q.lesson)||!lessonIds.has(q.lesson)||!text(q.prompt)||!Array.isArray(q.options)||q.options.length<2||q.options.length>10||q.options.some(x=>!text(x))||new Set(q.options).size!==q.options.length||!Number.isInteger(q.answer)||q.answer<0||q.answer>=q.options.length||!text(q.explanation)){errors.push(`${exam.id}: некорректный вопрос`);continue}
  }
 }
 return errors;
}
export const publicExam=exam=>({id:exam.id,revision:exam.revision,title:exam.title,description:exam.description,passPercent:exam.passPercent,questions:exam.questions.map(({id,lesson,prompt,options})=>({id,lesson,prompt,options}))});
export function gradeExam(exam,body,{allowUnanswered=false}={}){
 if(body?.revision!==exam.revision)return {status:409,error:'Набор вопросов изменился. Начните проверку заново.'};
 if(!Array.isArray(body.answers)||body.answers.length!==exam.questions.length||body.answers.some((a,i)=>!a||a.id!==exam.questions[i].id||!(allowUnanswered&&a.answer===null)&&(!Number.isInteger(a.answer)||a.answer<0||a.answer>=exam.questions[i].options.length)))return {status:400,error:'Ответьте на каждый вопрос в указанном порядке.'};
 const results=exam.questions.map((q,i)=>({id:q.id,lesson:q.lesson,correct:q.answer===body.answers[i].answer,answered:body.answers[i].answer!==null,explanation:q.explanation}));
 const correct=results.filter(r=>r.correct).length,total=results.length;
 return {status:200,result:{correct,total,passPercent:exam.passPercent,passed:correct*100>=exam.passPercent*total,results}};
}

// Validate self-contained historical sessions; they remain usable if the course changes.
export function validateExamSession(row){
 const stamp=v=>typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v));
 if(!row||typeof row.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(row.id)||!['active','completed'].includes(row.status)||!Number.isSafeInteger(row.version)||row.version<1||!stamp(row.created)||!stamp(row.updated)||typeof row.snapshot!=='string'||row.snapshot.length>200000||typeof row.answers!=='string'||row.answers.length>20000)return false;
 let exam,answers;try{exam=JSON.parse(row.snapshot);answers=JSON.parse(row.answers)}catch{return false}
 if(!exam||!Array.isArray(exam.questions))return false;
 const lessons=exam.questions.map(q=>({id:q?.lesson}));
 if(validateExams({version:1,exams:[exam]},{lessons}).length)return false;
 if(!Array.isArray(answers)||answers.length!==exam.questions.length||answers.some((a,i)=>a!==null&&(!Number.isInteger(a)||a<0||a>=exam.questions[i].options.length)))return false;
 if(row.deadline!==null&&(typeof row.deadline!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.deadline)||!Number.isFinite(Date.parse(row.deadline))||new Date(row.deadline).toISOString()!==row.deadline||![600000,1200000,1800000,3600000].includes(Date.parse(row.deadline)-Date.parse(row.created))))return false;
 if(row.status==='active'&&row.finished_reason!==null)return false;
 if(row.status==='completed'&&!['submitted','timeout'].includes(row.finished_reason))return false;
 if(row.finished_reason==='timeout'&&(row.deadline===null||Date.parse(row.updated)<Date.parse(row.deadline)))return false;
 if(row.finished_reason==='submitted'&&row.deadline!==null&&Date.parse(row.updated)>=Date.parse(row.deadline))return false;
 return row.status!=='completed'||row.finished_reason==='timeout'||answers.every(a=>a!==null);
}
export function examSessionView(row){
 const exam=JSON.parse(row.snapshot),answers=JSON.parse(row.answers);
 const result=row.status==='completed'?gradeExam(exam,{revision:exam.revision,answers:exam.questions.map((q,i)=>({id:q.id,answer:answers[i]}))},{allowUnanswered:row.finished_reason==='timeout'}).result:null;
 return {id:row.id,status:row.status,version:row.version,created:row.created,updated:row.updated,deadline:row.deadline,finishedReason:row.finished_reason,exam:publicExam(exam),answers,result};
}
