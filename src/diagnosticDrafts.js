// A tab-scoped recovery copy, never a substitute for the database or a backup.
const prefix='academy.diagnostic.v1.';
const fingerprint=questions=>questions.map(l=>({id:l.id,prompt:l.question.prompt,options:l.question.options}));
const key=id=>prefix+id;
function storage(){return window.sessionStorage}
export function readDiagnosticDraft(moduleId,questions){
 try{
  const raw=storage().getItem(key(moduleId));
  if(raw===null)return {answers:{},status:'ready',canWrite:true};
  let data;try{data=JSON.parse(raw)}catch{return {answers:{},status:'incompatible',raw,canWrite:false}};
  if(!data||data.version!==1||JSON.stringify(data.questions)!==JSON.stringify(fingerprint(questions))||!data.answers||typeof data.answers!=='object'||Array.isArray(data.answers))return {answers:{},status:'incompatible',raw,canWrite:false};
  const byId=new Map(questions.map(q=>[q.id,q]));
  if(Object.entries(data.answers).some(([id,value])=>!byId.has(id)||!Number.isInteger(value)||value<0||value>=byId.get(id).question.options.length))return {answers:{},status:'incompatible',raw,canWrite:false};
  const pending=data.pending;
  if(pending!==undefined&&(!pending||typeof pending.id!=='string'||!/^diag-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(pending.id)||!Array.isArray(pending.answers)||pending.answers.length!==questions.length||pending.answers.some((a,i)=>!Number.isInteger(a)||a<0||a>=questions[i].question.options.length||a!==data.answers[questions[i].id])))return {answers:{},status:'incompatible',raw,canWrite:false};
  return {answers:data.answers,pending,status:'ready',canWrite:true};
 }catch{return {answers:{},status:'unavailable',canWrite:false}}
}
export function writeDiagnosticDraft(moduleId,questions,answers,pending){
 try{storage().setItem(key(moduleId),JSON.stringify({version:1,questions:fingerprint(questions),answers,...(pending?{pending}:{})}));return true}catch{return false}
}
export function removeDiagnosticDraft(moduleId){try{storage().removeItem(key(moduleId));return true}catch{return false}}
