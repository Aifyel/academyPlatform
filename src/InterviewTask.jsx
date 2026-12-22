import React,{useEffect,useMemo,useRef,useState} from 'react';
import {CheckCircle2,ListChecks,RotateCcw} from 'lucide-react';
import {interviewTaskForLesson} from '../shared/interview-tasks.js';
import './design.css';

const MIN_ANSWER=120;
const storageKey=lessonId=>'academy.interview-task.v1.'+lessonId;
function storage(){try{return globalThis.sessionStorage||null}catch{return null}}
function loadDraft(lessonId){
 try{
  const raw=storage()?.getItem(storageKey(lessonId));if(!raw)return null;
  const value=JSON.parse(raw);if(!value||typeof value!=='object')return null;
  return {answer:typeof value.answer==='string'?value.answer:'',checks:value.checks&&typeof value.checks==='object'?value.checks:{}};
 }catch{return null}
}
export default function InterviewTask({lesson,onDirtyChange}){
 const task=useMemo(()=>interviewTaskForLesson(lesson.id),[lesson.id]);
 const [draft,setDraft]=useState(()=>loadDraft(lesson.id)||{answer:'',checks:{}});
 const [storageWarning,setStorageWarning]=useState('');
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 useEffect(()=>{
  let saved=false;try{const store=storage();if(store){store.setItem(storageKey(lesson.id),JSON.stringify(draft));saved=true}}catch{saved=false}
  if(alive.current)setStorageWarning(saved?'':'Черновик задания доступен только на этом экране: хранилище вкладки недоступно.');
  onDirtyChange?.(!saved);
 },[draft,lesson.id,onDirtyChange]);
 if(!task)return <div className="empty"><h3>Задание на репетицию готовится</h3><p>Для этой главы письменная репетиция пока не опубликована.</p></div>;
 const answerLength=draft.answer.trim().length;
 const remaining=[];
 if(answerLength<MIN_ANSWER)remaining.push(`Допишите черновик ответа: сейчас ${answerLength} из ${MIN_ANSWER} символов`);
 task.criteria.forEach((criterion,index)=>{if(!draft.checks['c'+(index+1)])remaining.push('Отметьте критерий: '+criterion)});
 const done=remaining.length===0;
 const reset=()=>{
  if(!confirm('Сбросить черновик ответа и критерии этого задания?'))return;
  setDraft({answer:'',checks:{}});
 };
 return <section className="panel sd-task" aria-labelledby={'interview-task-title-'+lesson.id}>
  <div className="sd-task-head">
   <div>
    <div className="lesson-label">РЕПЕТИЦИЯ · ПРАКТИКА В ГЛАВЕ</div>
    <h2 id={'interview-task-title-'+lesson.id}>{task.title}</h2>
    <p>{task.prompt}</p>
   </div>
   {done&&<CheckCircle2 size={30} aria-label="Задание репетиции выполнено"/>}
  </div>
  {storageWarning&&<p className="plan-error" role="alert">{storageWarning}</p>}
  <div className="sd-steps">
   <h3>Как выполнять задание</h3>
   <ol>{task.steps.map((step,index)=><li key={index}>{step}</li>)}</ol>
  </div>
  <label className="sd-rationale">Ваш черновик ответа<textarea aria-label="Черновик ответа" maxLength={6000} value={draft.answer} onChange={e=>setDraft(current=>({...current,answer:e.target.value}))} placeholder={task.placeholder}/></label>
  <p className="muted">Минимум {MIN_ANSWER} символов: сейчас {answerLength}. Прочитайте черновик вслух и отредактируйте сбивчивые места.</p>
  <div className="sd-progress" aria-label="Прогресс задания">
   <h3><ListChecks size={16}/> Ваш прогресс</h3>
   {done?<p className="sd-progress-done"><CheckCircle2 size={16}/> Черновик готов и критерии отмечены — задание репетиции выполнено.</p>
   :<ul>{remaining.map((item,index)=><li key={index}>{item}</li>)}</ul>}
  </div>
  <h3>Самопроверка по критериям</h3>
  <div className="sd-criteria">{task.criteria.map((criterion,index)=>{
   const id='c'+(index+1);
   return <label key={id}><input type="checkbox" checked={!!draft.checks[id]} onChange={e=>setDraft(current=>({...current,checks:{...current.checks,[id]:e.target.checked}}))}/>{criterion}</label>;
  })}</div>
  <div className="daily-actions">
   <button type="button" className="outline-btn" onClick={reset}><RotateCcw size={15}/> Сбросить задание</button>
  </div>
 </section>;
}
