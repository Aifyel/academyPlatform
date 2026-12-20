import React,{useEffect,useRef,useState} from 'react';
import {RotateCcw} from 'lucide-react';

export default function Reviews({reviews,catalog,onOpen,onModules,refresh}){
 const [pending,setPending]=useState(false),[error,setError]=useState(''),[now,setNow]=useState(Date.now());
 const locked=useRef(false);
 useEffect(()=>{const tick=()=>setNow(Date.now());const timer=setInterval(tick,30000);window.addEventListener('focus',tick);return()=>{clearInterval(timer);window.removeEventListener('focus',tick)}},[]);
 const update=async(r,remembered)=>{
  if(locked.current)return;locked.current=true;setPending(true);setError('');
  try{
   const response=await fetch('/api/reviews/'+encodeURIComponent(r.lesson),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({remembered,expectedDue:r.due,expectedInterval:r.interval_index})});
   const result=await response.json();if(!response.ok)throw new Error(result.error||'Не удалось сохранить повторение');
   try{await refresh()}catch{setError('Повторение сохранено, но список не обновился. Обновите страницу перед следующим действием.')}
  }catch(e){setError(e.message);try{await refresh()}catch{setError(e.message+' Не удалось обновить список; обновите страницу.')}}
  finally{setNow(Date.now());locked.current=false;setPending(false)}
 };
 const sorted=[...reviews].sort((a,b)=>Date.parse(a.due)-Date.parse(b.due));
 return <>{error&&<div className="plan-error" role="alert">{error}</div>}{sorted.length?sorted.map(r=>{const l=catalog.lessons.find(x=>x.id===r.lesson);const ready=Date.parse(r.due)<=now;return <div className="review-card" key={r.lesson}><div><div className="lesson-label">{ready?'ПОРА ПОВТОРИТЬ':'ЗАПЛАНИРОВАНО НА '+new Date(r.due).toLocaleString('ru-RU')}</div><h3>{l?.title||r.lesson}</h3><p>Можете объяснить эту тему своими словами?</p></div><div className="review-actions"><button className="outline-btn" disabled={!l} onClick={()=>onOpen(r.lesson)}>Открыть урок</button><button className="outline-btn" disabled={!ready||pending} onClick={()=>update(r,false)}>Не помню</button><button className="primary-btn" disabled={!ready||pending} onClick={()=>update(r,true)}>Помню</button></div></div>}):<div className="empty"><RotateCcw size={28}/><h3>Пока нет повторений</h3><p>Отметьте теорию изученной, и первое повторение появится через день.</p><button className="outline-btn" onClick={onModules}>Перейти к модулям</button></div>}<p className="notice">Ответить можно после наступления времени повторения. Интервалы 1, 3, 7, 14, 30, 60 и 90 дней — простая учебная настройка, не индивидуально оптимизированный алгоритм.</p></>;
}
