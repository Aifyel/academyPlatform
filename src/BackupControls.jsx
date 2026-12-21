import React from 'react';

// The general JSON backup is deliberately separate from the Docker PostgreSQL volume.
export default function BackupControls({onDownload,onRestore,onOpenPostgres}){
 const download=()=>{if(!confirm('Скачать JSON-копию данных академии? Она может содержать личные данные и исходный код и не защищена паролем. Постоянная база PostgreSQL и её архивы в эту копию не входят.'))return;onDownload()};
 return <section aria-labelledby="backup-heading">
  <h2 id="backup-heading">Резервная копия академии</h2>
  <p>JSON-копия содержит данные локальной базы академии, включая сохранённые прогресс, заметки, проекты и историю. Она не зашифрована приложением и может содержать личные данные и исходный код.</p>
  <div className="runner-warning standalone" role="note"><div><strong>Постоянный PostgreSQL сохраняется отдельно</strong><p>Docker-том PostgreSQL, его отдельные архивы и локальная библиотека снимков не входят в JSON-копию. Копирование только папки данных академии также не копирует Docker-том. Сохраните архив каждой нужной базы отдельно и проверьте восстановление. Временные базы, данные из хранилища вкладки браузера и несохранённые изменения редакторов в копию не входят.</p><button type="button" className="outline-btn" onClick={onOpenPostgres}>Открыть постоянный PostgreSQL</button></div></div>
  <p>Импорт JSON полностью заменяет данные академии. Перед импортом создаётся локальная копия базы; также сохраните отдельную копию. PostgreSQL при этом не восстанавливается и не заменяется.</p>
  <div className="backup-actions"><button type="button" className="outline-btn" onClick={download}>Скачать копию</button><label className="outline-btn backup-upload">Восстановить из файла<input type="file" accept="application/json,.json" onChange={onRestore}/></label></div>
  <p className="notice">JSON-копия ограничена 50 МиБ и поддерживает главы из текущего каталога. Для больших данных можно скопировать папку данных при остановленном приложении, но Docker-том необходимо сохранять отдельно.</p>
 </section>;
}
