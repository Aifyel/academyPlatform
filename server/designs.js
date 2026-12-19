import { calculate } from '../src/designMath.js';
export const componentTypes=['Client','DNS','CDN','Load Balancer','Reverse Proxy','API Gateway','Go Service','PostgreSQL','Database Replica','Redis','Kafka','RabbitMQ','Object Storage','Worker','Scheduler','External API','Monitoring','Logging','Tracing'];
const key=/^[a-zA-Z0-9_-]{1,64}$/;
const string=(x,max)=>typeof x==='string'&&x.length<=max;
export function validateDiagram(diagram){
 if(!diagram||typeof diagram!=='object'||Array.isArray(diagram)||!Array.isArray(diagram.nodes)||!Array.isArray(diagram.edges)||diagram.nodes.length>100||diagram.edges.length>300)return 'Некорректная схема';
 if(diagram.model!==undefined && (!diagram.model || typeof diagram.model!=='object' || !calculate(diagram.model)))return 'Некорректные параметры нагрузки';
 const ids=new Set();
 for(const n of diagram.nodes){
  if(!n||!key.test(n.id||'')||ids.has(n.id)||!componentTypes.includes(n.type)||!string(n.label,80)||!n.label.trim()||!string(n.description,500)||!Number.isFinite(n.x)||!Number.isFinite(n.y)||n.x<0||n.y<0||n.x>2000||n.y>2000)return 'Некорректный компонент';
  ids.add(n.id);
 }
 const seen=new Set();
 for(const e of diagram.edges){if(!e||!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||seen.has(`${e.from}:${e.to}`))return 'Некорректное соединение';seen.add(`${e.from}:${e.to}`)}
 return null;
}
export function validateDesign(title,diagram){if(!string(title,100)||!title.trim())return 'Укажите название схемы';return validateDiagram(diagram)}
