import React,{useState} from 'react';
import {Lightbulb} from 'lucide-react';
import {validateLessonContent} from '../shared/lesson-content.js';
function LessonFigure({block}){const [failed,setFailed]=useState(false);return <figure className="lesson-figure">{failed?<p role="alert">Иллюстрация недоступна: {block.alt}</p>:<img src={'/api/lesson-assets/'+block.asset} alt={block.alt} loading="lazy" onError={()=>setFailed(true)}/>}{block.caption&&<figcaption>{block.caption}</figcaption>}</figure>}
export default function LessonContent({lesson,lessons,onOpen}){
 if(lesson.content===undefined)return <><h2>Разбираемся в теме</h2><p>{lesson.theory}</p><h3>Пример на Go</h3><pre><code>{lesson.example}</code></pre><h3>Применение в backend</h3><p>{lesson.backend}</p><div className="warning"><Lightbulb size={19}/><div><strong>На что обратить внимание</strong><p>{lesson.mistake}</p></div></div></>;
 const errors=validateLessonContent(lesson.content,new Set(lessons.map(x=>x.id)));if(errors.length)return <p role="alert">Содержимое главы не поддерживается или повреждено. Кнопка отметки о прочтении недоступна.</p>;
 return <>{lesson.content.blocks.map((b,i)=>{
  switch(b.type){
   case 'heading':return b.level===2?<h2 key={i}>{b.text}</h2>:<h3 key={i}>{b.text}</h3>;
   case 'paragraph':return <p key={i}>{b.parts.map((part,j)=>part.type==='code'?<code key={j}>{part.text}</code>:part.type==='strong'?<strong key={j}>{part.text}</strong>:<React.Fragment key={j}>{part.text}</React.Fragment>)}</p>;
   case 'code':return <pre key={i} aria-label={'Код: '+b.language}><code>{b.text}</code></pre>;
   case 'list':{const Tag=b.ordered?'ol':'ul';return <Tag key={i}>{b.items.map((item,j)=><li key={j}>{item}</li>)}</Tag>}
   case 'callout':return <div key={i} className={b.kind==='warning'?'warning':'lesson-note'}><Lightbulb size={19}/><div><strong>{b.title}</strong><p>{b.text}</p></div></div>;
   case 'table':return <div className="lesson-table-wrap" key={i}><table><thead><tr>{b.headers.map((h,j)=><th scope="col" key={j}>{h}</th>)}</tr></thead><tbody>{b.rows.map((row,j)=><tr key={j}>{row.map((cell,k)=><td key={k}>{cell}</td>)}</tr>)}</tbody></table></div>;
   case 'image':return <LessonFigure key={i+':'+b.asset} block={b}/>;
   case 'lessonLink':return <p key={i}><button className="text-link" onClick={()=>onOpen(b.lesson)}>{b.text}</button></p>;
  }
 })}</>;
}
