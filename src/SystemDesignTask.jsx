import React,{useEffect,useMemo,useRef,useState} from 'react';
import {CheckCircle2,Calculator,Link2,Save,Trash2,X} from 'lucide-react';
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
   model:{...defaultInputs,...(task.calculation?.model||{}),...(value.model||{})},
   result:value.result&&typeof value.result==='object'?value.result:null,
   designId:value.designId||null,designVersion:value.designVersion||null,savedSignature:value.savedSignature||null
  };
 }catch{return null}
}
function signature(draft){return JSON.stringify({components:draft.components,edges:draft.edges,rationale:draft.rationale,checks:draft.checks,model:draft.model})}
export default function SystemDesignTask({lesson,onDirtyChange,onOpenDesignLab,onOpenDesignCase}){
 const task=useMemo(()=>systemDesignTaskForLesson(lesson.id),[lesson.id]);
 const [draft,setDraft]=useState(()=>task?loadDraft(lesson.id,task)||{components:{},edges:[],rationale:'',checks:{},model:{...defaultInputs,...(task.calculation?.model||{})},result:null,designId:null,designVersion:null,savedSignature:null}:null);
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
  setDraft({components:{},edges:[],rationale:'',checks:{},model:{...defaultInputs,...(task.calculation?.model||{})},result:null,designId:null,designVersion:null,savedSignature:null});setFrom('');setTo('');setError('');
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
 return <section className="panel sd-task" aria-labelledby={'sd-task-title-'+lesson.id}>
  <div className="sd-task-head">
   <div>
    <div className="lesson-label">ПОСТРОЙТЕ СИСТЕМУ · ПРАКТИКА В ГЛАВЕ</div>
    <h2 id={'sd-task-title-'+lesson.id}>{task.title}</h2>
    <p>{task.scenario}</p>
   </div>
   {draft.result?.passed&&<CheckCircle2 size={30} aria-label="Схема прошла проверку задания"/>}
  </div>
  {storageWarning&&<p className="plan-error" role="alert">{storageWarning}</p>}
  {error&&<p className="plan-error" role="alert">{error}</p>}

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

  {task.calculation&&<div className="sd-calculation">
   <h3><Calculator size={17}/> 3. Проверьте расчёт</h3>
   <p className="muted">{task.calculation.hint}</p>
   <div className="calc-fields">
    {task.calculation.fields.map(field=>field==='unit'
     ?<label key={field}>Единицы хранения<select aria-label="Единицы хранения" value={draft.model.unit||'MiB'} onChange={e=>change({model:{...draft.model,unit:e.target.value}})}>{['MB','MiB','GB','GiB'].map(u=><option key={u}>{u}</option>)}</select></label>
     :<label key={field}>{calcLabels[field]||field}<input aria-label={calcLabels[field]||field} type="number" min="0" max={['readPercent','hitPercent'].includes(field)?100:undefined} value={draft.model[field]??defaultInputs[field]} onChange={e=>change({model:{...draft.model,[field]:e.target.value===''?'':Number(e.target.value)}})}/></label>)}
   </div>
   {result?<div className="calc-results">{task.calculation.expected.map(item=><div key={item.metric}><span>{item.label}</span><strong>{new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(result[item.metric])}</strong></div>)}</div>:<p className="calc-error">Проверьте ввод: значения неотрицательны, проценты от 0 до 100.</p>}
  </div>}

  <h3>Обоснование</h3>
  <label className="sd-rationale">{task.rationalePrompt}<textarea aria-label="Обоснование схемы" maxLength={4000} value={draft.rationale} onChange={e=>change({rationale:e.target.value})} placeholder="Запишите границы, компромиссы, допущения и поведение при отказах…"/></label>
  <p className="muted">Минимум {task.minRationale} символов: сейчас {draft.rationale.trim().length}.</p>

  <h3>Самопроверка по критериям главы</h3>
  <div className="sd-criteria">{task.checks.map(check=> <label key={check.id}><input type="checkbox" checked={!!draft.checks[check.id]} onChange={e=>change({checks:{...draft.checks,[check.id]:e.target.checked}})} />{check.label}</label>)}</div>

  <div className="daily-actions">
   <button type="button" className="primary-btn" onClick={check}>Проверить схему</button>
   <button type="button" className="outline-btn" disabled={busy} onClick={saveDiagram}><Save size={15}/> {busy?'Сохранение…':saved?'Схема сохранена':'Сохранить схему'}</button>
   <button type="button" className="outline-btn" onClick={reset}><Trash2 size={15}/> Сбросить задание</button>
   {onOpenDesignLab&&<button type="button" className="text-link" onClick={onOpenDesignLab}>Свободная лаборатория</button>}{onOpenDesignCase&&<button type="button" className="text-link" onClick={onOpenDesignCase}>Подробный разбор кейса</button>}
  </div>
  {draft.designId&&<p className="muted">{saved?'Текущая версия схемы сохранена.':'Была сохранена схема; после правок нажмите «Сохранить схему», чтобы обновить копию.'}</p>}
  {draft.result&&<div className={'feedback '+(draft.result.passed?'success':'wrong')} role="status">
   <strong>{draft.result.passed?'Задание собрано верно.':'Схема почти готова — исправьте замечания.'}</strong>
   {draft.result.passed?<p>Топология и расчёт соответствуют заданию главы. Обоснование остаётся вашей самопроверкой и не является оценкой профессионального уровня.</p>:<ul>{draft.result.issues.map(issue=><li key={issue.id}><strong>{issue.label}:</strong> {issue.detail}</li>)}</ul>}
  </div>}
 </section>;
}
