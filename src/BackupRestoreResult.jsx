import React from 'react';
import ShutdownControl from './ShutdownControl.jsx';
export default function BackupRestoreResult({result,onReload=()=>window.location.reload()}){
 return <main className="content"><section className="panel" aria-live="polite">
  <h1>Восстановление копии академии</h1>
  {result.phase==='pending'?<p role="status">Импорт выполняется. Дождитесь ответа и не закрывайте страницу.</p>:<>
   {result.phase==='success'?<p role="status">Сервер подтвердил импорт. Обновите страницу, чтобы загрузить восстановленные данные.</p>:result.phase==='rejected'?<p role="alert">Сервер сообщил об ошибке: {result.message} Обновите страницу и проверьте текущие данные перед повторной попыткой.</p>:<p role="alert">Ответ об импорте не получен или не подтверждён. Данные могли быть заменены. Операция могла ещё не завершиться; дождитесь завершения работы приложения, затем запустите его снова и проверьте данные. Не повторяйте импорт автоматически.</p>}
   <p>Другие вкладки могут содержать устаревшие данные. Постоянный PostgreSQL и его архивы этим импортом не восстанавливаются.</p>
   {result.phase==='unknown'?<ShutdownControl/>:<button type="button" className="primary-btn" onClick={onReload}>Обновить страницу</button>}
  </>}
 </section></main>;
}
