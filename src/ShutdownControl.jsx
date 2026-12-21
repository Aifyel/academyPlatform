import React,{useRef,useState} from 'react';
export default function ShutdownControl(){
 const [state,setState]=useState('idle'),[message,setMessage]=useState('');const lock=useRef(false);
 const stop=async()=>{if(lock.current||!confirm('Остановить локальное приложение? Сохраните изменения и завершите работу в других вкладках. Временные лаборатории могут потерять данные, постоянная база PostgreSQL сохраняется в томе. Продолжить?'))return;lock.current=true;setState('sending');setMessage('');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{const response=await fetch('/api/application/shutdown',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true}),signal:controller.signal});const data=await response.json();if(!response.ok){setState('idle');setMessage(data.error||'Сервер отклонил запрос.');lock.current=false;return}if(data?.accepted!==true)throw Error('Ответ не подтверждён');setState('accepted');setMessage('Запрос принят. Подождите завершения работы сервера; это сообщение не подтверждает остановку процесса. Для повторного запуска используйте ярлык или Start-Academy.cmd.')}
  catch{setState('unknown');setMessage('Ответ не получен: сервер мог начать остановку. Проверьте состояние приложения перед повторным запуском; автоматический повтор не выполняется.')}finally{clearTimeout(timer)}
 };
 return <section><h2>Завершение работы</h2><p className="muted">Сохраните изменения во всех вкладках. Сервер дождётся активных обработчиков, затем попытается закрыть лаборатории и базу; ожидание может затянуться, очистка Docker не гарантируется. Постоянный том PostgreSQL не удаляется.</p><button className="outline-btn" disabled={state!=='idle'} onClick={stop}>Остановить приложение</button>{message&&<p role={state==='idle'||state==='unknown'?'alert':'status'}>{message}</p>}</section>
}
