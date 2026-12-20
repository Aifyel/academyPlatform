import React,{useEffect,useRef,useState} from 'react';
import {Bookmark,ArrowRight} from 'lucide-react';

async function api(path,method='GET',body){const response=await fetch('/api'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const data=await response.json();if(!response.ok)throw new Error(data.error||'Ошибка запроса');return data}
function useOperation(){
 const locked=useRef(false),live=useRef(true);const [busy,setBusy]=useState(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[]);
 const run=async fn=>{if(locked.current)return;locked.current=true;setBusy(true);try{await fn(()=>live.current)}finally{locked.current=false;if(live.current)setBusy(false)}};
 return {busy,run};
}
export function BookmarkControl({lesson,bookmarked,refresh}){
 const {busy,run}=useOperation(),[target,setTarget]=useState(null),[error,setError]=useState('');
 const write=value=>run(async live=>{setError('');setTarget(value);try{await api('/bookmarks/'+encodeURIComponent(lesson),'PUT',{bookmarked:value});try{await refresh();if(live())setTarget(null)}catch{if(live())setError('Закладка сохранена, но не удалось обновить состояние. Повторите действие или обновите страницу.')}}catch(e){if(live())setError('Не удалось подтвердить изменение закладки: '+e.message+'. Повтор безопасен.')}});
 const reload=()=>run(async live=>{setError('');try{await refresh();if(live())setTarget(null)}catch(e){if(live())setError('Не удалось обновить состояние: '+e.message)}});
 return <div><button className={'bookmark-btn '+(bookmarked?'selected':'')} disabled={busy||target!==null} aria-pressed={bookmarked} onClick={()=>write(!bookmarked)}><Bookmark size={17}/> {bookmarked?'В закладках':'В закладки'}</button>{error&&<div className="plan-error" role="alert">{error} <button className="outline-btn" disabled={busy} onClick={()=>write(target)}>Повторить</button>{' '}<button className="outline-btn" disabled={busy} onClick={reload}>Обновить состояние</button></div>}</div>;
}
export function CompleteTheory({lesson,refresh,onComplete,completed}){
 const {busy,run}=useOperation(),[error,setError]=useState('');
 const submit=()=>run(async live=>{setError('');try{await api('/lessons/'+encodeURIComponent(lesson)+'/complete','POST',{});try{await refresh()}catch{if(live())setError('Теория отмечена, но прогресс не обновился. Повторите действие или обновите страницу.');return}if(live())onComplete()}catch(e){if(live())setError('Не удалось подтвердить отметку: '+e.message+'. Повтор не изменит существующее расписание повторений.')}});
 return <div><div className="lesson-actions"><button className="primary-btn" disabled={busy} onClick={submit}>{busy?'Сохранение…':completed?'Перейти к мини-тесту':'Отметить теорию изученной'} <ArrowRight size={16}/></button><span>Это не означает освоение темы</span></div>{error&&<p className="plan-error" role="alert">{error}</p>}</div>;
}
export function LessonQuiz({lesson,refresh}){
 const {busy,run}=useOperation(),[answer,setAnswer]=useState(null),[result,setResult]=useState(null),[error,setError]=useState('');
 const submit=()=>run(async live=>{setError('');try{const result=await api('/lessons/'+encodeURIComponent(lesson.id)+'/quiz','POST',{answer});if(live())setResult(result);try{await refresh()}catch{if(live())setError('Ответ проверен, но прогресс не обновился. Обновите страницу или проверьте ответ ещё раз.')}}catch(e){if(live())setError('Не удалось проверить ответ: '+e.message+'. Повторная проверка безопасна.')}});
 return <div className="panel quiz-panel"><div className="lesson-label">ПРОВЕРКА ЗНАНИЙ</div><h2>{lesson.question.prompt}</h2><p className="muted">Попробуйте ответить самостоятельно, прежде чем проверять ответ.</p><div className="answers">{lesson.question.options.map((o,i)=><label key={i} className={answer===i?'chosen':''}><input type="radio" name={'quiz-'+lesson.id} disabled={busy} checked={answer===i} onChange={()=>{setAnswer(i);setResult(null);setError('')}}/>{o}</label>)}</div><button className="primary-btn" disabled={busy||answer===null} onClick={submit}>{busy?'Проверка…':'Проверить ответ'}</button>{error&&<p className="plan-error" role="alert">{error}</p>}{result&&<div className={'feedback '+(result.correct?'success':'wrong')} role="status"><strong>{result.correct?'Верно!':'Попробуйте ещё раз.'}</strong> {result.explanation}</div>}</div>;
}
