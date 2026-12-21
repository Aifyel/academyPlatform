import React,{useEffect,useMemo,useRef,useState} from 'react';
import {CheckCircle2,Calculator,Link2,Save,Trash2,X,ListChecks,Lightbulb} from 'lucide-react';
import {systemDesignTaskForLesson,evaluateSystemDesignTask,normalizeTaskEdges} from '../shared/system-design-tasks.js';
import {calculate,defaultInputs} from './designMath.js';
import './design.css';

const calcLabels={requests:'Запросов в сутки',peak:'Коэффициент пика',readPercent:'Чтение, %',hitPercent:'Cache hit rate, %',records:'Количество записей',recordSize:'Байт на запись',arrival:'Поступает в секунду',processing:'Обрабатывается в секунду',duration:'Длительность пика, сек'};
const storageKey=lessonId=>'academy.sd-task.v1.'+lessonId;
function storage(){try{return globalThis.sessionStorage||null}catch{return null}}
function loadDraft(lessonId,task){
 try{
  const raw=storage()?.getItem(storageKey(lessonId));if(!raw)return null;
  const value=JSON.parse(raw);if(!value||typeof value!=='object')return null;
  return {
   components:value.components&&typeof value.components==='object'?value.components:{},
   edges:Array.isArray(value.edges)?value.edges.filter(e=>e&&typeof e.from==='string'&&typeof e.to==='string'):[[]][0]||[],
   rationale:typeof value.rationale==='string'?value.rationale:'',
   checks:value.checks&&typeof value.checks==='object'?value.checks:{},
   decisions:value.decisions&&typeof value.decisions==='object'?value.decisions:{},
   model:{...defaultInputs,...(task.calculation?.model||{}),...(value.model||{})},
   result:value.result&&typeof value.result==='object'?value.result:null,
   designId:value.designId||null,designVersion:value.designVersion||null,savedSignature:value.savedSignature||null
  };
 }catch{return null}
}
function signature(draft){return JSON.stringify({components:draft.components,edges:draft.edges,rationale:draft.rationale,checks:draft.checks,decisions:draft.decisions,model:draft.model})}
export default function SystemDesignTask({lesson,onDirtyChange,onOpenDesignLab,onOpenDesignCase}){
 const task=useMemo(()=>systemDesignTaskForLesson(lesson.id),[lesson.id]);
 const [draft,setDraft]=useState(()=>task?loadDraft(lesson.id,task)||{components:{},edges:[],rationale:'',checks:{},decisions:{},model:{...defaultInputs,...(task.calculation?.model||{})},result:null,designId:null,designVersion:null,savedSignature:null}:null);
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[storageWarning,setStorageWarning]=useState('');
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 useEffect(()=>{
  if(!task||!draft)return;
  let saved=false;try{const store=storage();if(store){store.setItem(storageKey(lesson.id),JSON.stringify(draft));saved=true}}catch{saved=false}
  setStorageWarning(saved?'':'Черновик задания доступен только на этом экране: хранилище вкладки недоступно.');
  onDirtyChange?.(!saved);
 },[draft,lesson.id,task,onDirtyChange]);
 if(!task)return <div className="empty"><h3>Задание на построение системы готовится</h3><p>Для этой главы интерактивная схема пока не опубликована.</p></div>;
 const included=task.components.filter(c=>draft.components[c.key]);
 const includedKeys=new Set(included.map(c=>c.key));
 const byKey=new Map(task.components.map(c=>[c.key,c]));
 const labelOf=key=>byKey.get(key)?.label||key;
 const result=calculate({...defaultInputs,...draft.model});
 const saved=!!draft.designId&&draft.savedSignature===signature(draft);
 const change=patch=>setDraft(current=>({...current,...patch,result:null}));
 const toggle=key=>change({components:{...draft.components,[key]:!draft.components[key]},edges:draft.edges.filter(e=>draft.components[key]?false:true)});
 const addEdge=()=>{
  setError('');
  if(!from||!to||from===to||!includedKeys.has(from)||!includedKeys.has(to)){setError('Выберите два разных компонента из уже добавленных на схему.');return}
  if(draft.edges.some(e=>e.from===from&&e.to===to)){setError('Такая связь уже есть на схеме.');return}
  change({edges:[...draft.edges,{from,to}]});
 };
 const check=()=>{
  setError('');
  const evaluated=evaluateSystemDesignTask(task,draft);
  setDraft(current=>({...current,result:evaluated}));
 };
 const reset=()=>{
  if(!confirm('Сбросить схему, обоснование и расчёт этого задания? Сохранённая в лаборатории копия не удалится.'))return;
  setDraft({components:{},edges:[],rationale:'',checks:{},decisions:{},model:{...defaultInputs,...(task.calculation?.model||{})},result:null,designId:null,designVersion:null,savedSignature:null});setFrom('');setTo('');setError('');
 };
 const saveDiagram=async()=>{
  if(busy)return;
  if(!included.length){setError('Добавьте хотя бы один компонент, прежде чем сохранять схему.');return}
  if(!result){setError('Проверьте параметры расчёта нагрузки перед сохранением.');return}
  setBusy(true);setError('');
  const diagram={
   nodes:included.map((c,index)=>({id:c.key,type:c.type,label:c.label,description:'',x:30+(index%5)*160,y:30+(Math.floor(index/5)%4)*105})),
   edges:normalizeTaskEdges(draft.edges),
   model:{...defaultInputs,...draft.model}
  };
  try{
   const response=await fetch('/api/designs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:(lesson.number+' · '+task.title).slice(0,100),diagram})});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Не удалось сохранить схему');
   if(alive.current)setDraft(current=>({...current,designId:data.id,designVersion:data.version,savedSignature:signature(current)}));
  }catch(e){if(alive.current)setError(e.message)}
  finally{if(alive.current)setBusy(false)}
 };
 // Friendly live progress: everything the final check needs is visible while
 // building, so the learner never has to guess hidden requirements.
 const presentEdges=new Set(draft.edges.map(e=>e.from+'→'+e.to));
 const remaining=[];
 for(const key of task.required)if(!draft.components[key])remaining.push('Добавьте компонент: '+labelOf(key));
 for(const key of task.forbidden)if(draft.components[key])remaining.push('Уберите компонент: '+labelOf(key)+' — он усложняет эту топологию');
 for(const [a,b] of task.edges)if(!presentEdges.has(a+'→'+b))remaining.push(`Соедините: ${labelOf(a)} → ${labelOf(b)}`);
 for(const [a,b] of task.forbiddenEdges)if(presentEdges.has(a+'→'+b))remaining.push(`Уберите вредную связь: ${labelOf(a)} → ${labelOf(b)}`);
 for(const item of task.decisions||[]){
  const chosen=(draft.decisions||{})[item.id];
  if(!chosen)remaining.push('Ответьте на решение: '+item.question);
 }
 if(task.calculation){
  if(!result)remaining.push('Исправьте ввод расчёта нагрузки');
  else for(const expected of task.calculation.expected){
   const value=result[expected.metric];
   if(!(value>=expected.min&&value<=expected.max))remaining.push(`Исправьте расчёт: ${expected.label} сейчас ${value}, ориентир ${expected.min}–${expected.max}`);
  }
 }
 const rationaleLength=draft.rationale.trim().length;
 if(rationaleLength<(task.minRationale||60))remaining.push(`Допишите обоснование: сейчас ${rationaleLength} из ${task.minRationale||60} символов`);
 for(const criterion of task.checks)if(!draft.checks[criterion.id])remaining.push('Отметьте критерий: '+criterion.label);
 return <section className="panel sd-task" aria-labelledby={'sd-task-title-'+lesson.id}>
  <div className="sd-task-head">
   <div>
    <div className="lesson-label">ПОСТРОЙТЕ СИСТЕМУ · ПРАКТИКА В ГЛАВЕ</div>
    <h2 id={'sd-task-title-'+lesson.id}>{task.title}</h2>
    <p className="sd-goal"><strong>Цель задания:</strong> {task.goal}</p>
    <p>{task.scenario}</p>
   </div>
   {draft.result?.passed&&<CheckCircle2 size={30} aria-label="Схема прошла проверку задания"/>}
  </div>
  {storageWarning&&<p className="plan-error" role="alert">{storageWarning}</p>}
  {error&&<p className="plan-error" role="alert">{error}</p>}

  <div className="sd-steps">
   <h3>Как выполнять задание</h3>
   <ol>{task.steps.map((step,index)=><li key={index}>{step}</li>)}</ol>
   <details className="sd-hint">
    <summary><Lightbulb size={15}/> Подсказка к главе</summary>
    <p>{task.hint}</p>
   </details>
  </div>

  <h3>1. Добавьте компоненты</h3>
  <div className="sd-palette" role="group" aria-label="Компоненты системы">
   {task.components.map(c=><button type="button" key={c.key} className={'sd-component'+(draft.components[c.key]?' selected':'')} aria-pressed={!!draft.components[c.key]} onClick={()=>toggle(c.key)}>{c.label}</button>)}
  </div>

  <h3>2. Соедините компоненты</h3>
  <div className="sd-connect">
   <label>От <select aria-label="Источник связи" value={from} onChange={e=>setFrom(e.target.value)}><option value="">Выберите компонент</option>{included.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
   <label>К <select aria-label="Приёмник связи" value={to} onChange={e=>setTo(e.target.value)}><option value="">Выберите компонент</option>{included.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
   <button type="button" className="outline-btn" disabled={included.length<2} onClick={addEdge}><Link2 size={15}/> Соединить компоненты</button>
  </div>
  <div className="sd-scheme" aria-label="Ваша схема">
   {included.length===0?<p className="muted">Схема пуста: добавьте компоненты выше.</p>:<>
    <div className="sd-nodes">{included.map(c=><span className="sd-node" key={c.key}>{c.label}</span>)}</div>
    {draft.edges.length>0&&<ul className="sd-edges">{draft.edges.map((edge,index)=>{
     const fromLabel=included.find(c=>c.key===edge.from)?.label||edge.from,toLabel=included.find(c=>c.key===edge.to)?.label||edge.to;
     return <li key={index}><span>{fromLabel} → {toLabel}</span><button type="button" aria-label={'Удалить связь '+fromLabel+' → '+toLabel} onClick={()=>change({edges:draft.edges.filter((_,i)=>i!==index)})}><X size={14}/></button></li>})}</ul>}
   </>}
  </div>

  <div className="sd-progress" aria-label="Прогресс задания">
   <h3><ListChecks size={16}/> Ваш прогресс</h3>
   {remaining.length===0?<p className="sd-progress-done"><CheckCircle2 size={16}/> Всё собрано: топология, решения, расчёт и обоснование на месте — можно нажимать «Проверить схему».</p>
   :<ul>{remaining.map((item,index)=><li key={index}>{item}</li>)}</ul>}
  </div>

  {(task.decisions||[]).length>0&&<div className="sd-decisions">
   <h3>3. Примите ключевые решения главы</h3>
   {task.decisions.map(item=>{
    const chosenId=(draft.decisions||{})[item.id];
    const chosen=(item.options||[]).find(option=>option.id===chosenId);
    return <fieldset key={item.id} className="sd-decision">
     <legend>{item.question}</legend>
     {item.options.map(option=>{
      const inputId=`sd-decision-${lesson.id}-${item.id}-${option.id}`;
      return <label key={option.id} htmlFor={inputId} className={'sd-decision-option'+(chosenId===option.id?' selected':'')}>
       <input id={inputId} type="radio" name={`sd-decision-${lesson.id}-${item.id}`} value={option.id} checked={chosenId===option.id} onChange={()=>change({decisions:{...draft.decisions,[item.id]:option.id}})}/>
       {option.label}
      </label>;
     })}
     {chosen&&!chosen.correct&&<p className="sd-decision-feedback" role="status">{chosen.feedback||'Этот выбор не подходит для условий главы.'}</p>}
     {chosen&&chosen.correct&&<p className="sd-decision-ok" role="status"><CheckCircle2 size={14}/> Верное решение для этой главы.</p>}
    </fieldset>;
   })}
  </div>}

  {task.calculation&&<div className="sd-calculation">
   <h3><Calculator size={17}/> 4. Проверьте расчёт</h3>
   <p className="muted">{task.calculation.hint}</p>
   <div className="calc-fields">
    {task.calculation.fields.map(field=>field==='unit'
     ?<label key={field}>Единицы хранения<select aria-label="Единицы хранения" value={draft.model.unit||'MiB'} onChange={e=>change({model:{...draft.model,unit:e.target.value}})}>{['MB','MiB','GB','GiB'].map(u=><option key={u}>{u}</option>)}</select></label>
     :<label key={field}>{calcLabels[field]||field}<input aria-label={calcLabels[field]||field} type="number" min="0" max={['readPercent','hitPercent'].includes(field)?100:undefined} value={draft.model[field]??defaultInputs[field]} onChange={e=>change({model:{...draft.model,[field]:e.target.value===''?'':Number(e.target.value)}})}/></label>)}
   </div>
   {result?<div className="calc-results">{task.calculation.expected.map(item=><div key={item.metric}><span>{item.label}</span><strong>{new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(result[item.metric])}</strong><small>ориентир {item.min}–{item.max}</small></div>)}</div>:<p className="calc-error">Проверьте ввод: значения неотрицательны, проценты от 0 до 100.</p>}
  </div>}

  <h3>Обоснование</h3>
  <label className="sd-rationale">{task.rationalePrompt}<textarea aria-label="Обоснование схемы" maxLength={4000} value={draft.rationale} onChange={e=>change({rationale:e.target.value})} placeholder="Запишите границы, компромиссы, допущения и поведение при отказах…"/></label>
  <p className="muted">Минимум {task.minRationale} символов: сейчас {rationaleLength}.</p>

  <h3>Самопроверка по критериям главы</h3>
  <div className="sd-criteria">{task.checks.map(criterion=> <label key={criterion.id}><input type="checkbox" checked={!!draft.checks[criterion.id]} onChange={e=>change({checks:{...draft.checks,[criterion.id]:e.target.checked}})} />{criterion.label}</label>)}</div>

  <div className="daily-actions">
   <button type="button" className="primary-btn" onClick={check}>Проверить схему</button>
   <button type="button" className="outline-btn" disabled={busy} onClick={saveDiagram}><Save size={15}/> {busy?'Сохранение…':saved?'Схема сохранена':'Сохранить схему'}</button>
   <button type="button" className="outline-btn" onClick={reset}><Trash2 size={15}/> Сбросить задание</button>
   {onOpenDesignLab&&<button type="button" className="text-link" onClick={onOpenDesignLab}>Свободная лаборатория</button>}{onOpenDesignCase&&<button type="button" className="text-link" onClick={onOpenDesignCase}>Подробный разбор кейса</button>}
  </div>
  {draft.designId&&<p className="muted">{saved?'Текущая версия схемы сохранена.':'Была сохранена схема; после правок нажмите «Сохранить схему», чтобы обновить копию.'}</p>}
  {draft.result&&<div className={'feedback '+(draft.result.passed?'success':'wrong')} role="status">
   <strong>{draft.result.passed?'Задание собрано верно.':'Схема почти готова — исправьте замечания.'}</strong>
   {draft.result.passed?<p>Топология, решения и расчёт соответствуют заданию главы. Обоснование остаётся вашей самопроверкой и не является оценкой профессионального уровня.</p>:<ul>{draft.result.issues.map(issue=><li key={issue.id}><strong>{issue.label}:</strong> {issue.detail}</li>)}</ul>}
  </div>}
 </section>;
}
