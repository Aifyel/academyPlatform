import React,{useEffect,useState} from 'react';

export default function Diagnostic({catalog,onOpen,onDirtyChange}){
 const [moduleId,setModuleId]=useState(catalog.modules[0].id),[answers,setAnswers]=useState({}),[result,setResult]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const module=catalog.modules.find(m=>m.id===moduleId);
 const questions=module.lessons.map(id=>catalog.lessons.find(l=>l.id===id));
 const dirty=!result&&Object.keys(answers).length>0;
 useEffect(()=>{onDirtyChange(dirty);const handler=e=>{if(dirty){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler)},[dirty,onDirtyChange]);
 const reset=()=>{setAnswers({});setResult(null);setError('')};
 const chooseModule=e=>{if(dirty&&!confirm('Незавершённые ответы будут потеряны. Продолжить?'))return;setModuleId(e.target.value);reset()};
 const submit=async()=>{setBusy(true);setError('');try{const response=await fetch('/api/diagnostic',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({module:moduleId,answers:questions.map(l=>answers[l.id])})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Не удалось проверить ответы');setResult(data)}catch(e){setError(e.message)}finally{setBusy(false)}};
 return <section className="diagnostic">
  <div className="diagnostic-intro"><p>Короткая самопроверка по одному модулю. Используются те же вопросы, что в мини-тестах уроков: это не экзамен и не оценка профессионального уровня.</p><p>Ответы и результат не сохраняются и не изменяют прогресс. При выходе или обновлении страницы они исчезнут.</p></div>
  <label className="diagnostic-module">Модуль <select value={moduleId} disabled={busy} onChange={chooseModule}>{catalog.modules.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
  {error&&<p className="plan-error" role="alert">{error}</p>}
  {result?<div aria-live="polite"><h2>Правильных ответов: {result.correct} из {result.total}</h2><p>Результат отражает только эти вопросы. Разберите ошибки и изучите соответствующие главы.</p>{result.results.map((r,i)=><article className="diagnostic-question" key={r.lesson}><h3>{questions[i].title}: {r.correct?'верно':'неверно'}</h3><p>{r.explanation}</p><button className="outline-btn" onClick={()=>onOpen(r.lesson)}>Открыть главу</button></article>)}<button className="primary-btn" onClick={reset}>Пройти заново</button></div>:
  <><p>Отвечено {Object.keys(answers).length} из {questions.length}</p>{questions.map((l,i)=><fieldset className="diagnostic-question" key={l.id} disabled={busy}><legend>{i+1}. {l.title}</legend><p>{l.question.prompt}</p>{l.question.options.map((option,n)=><label className="diagnostic-option" key={n}><input type="radio" name={'diagnostic-'+l.id} checked={answers[l.id]===n} onChange={()=>setAnswers({...answers,[l.id]:n})}/> {option}</label>)}</fieldset>)}<button className="primary-btn" disabled={busy||questions.some(l=>answers[l.id]===undefined)} onClick={submit}>{busy?'Проверка…':'Проверить ответы'}</button></>}
 </section>;
}
