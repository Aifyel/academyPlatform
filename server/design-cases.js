import {readFileSync} from 'node:fs';
import {validateDesign} from './designs.js';
export const defaultDesignCases=JSON.parse(readFileSync(new URL('../content/design-cases.json',import.meta.url),'utf8'));
export const MAX_CASE_DRAFTS=1000,MAX_CASE_ATTEMPTS=100;
const id=x=>typeof x==='string'&&/^[a-z0-9-]{1,80}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const text=(x,max,nonempty=false)=>typeof x==='string'&&x.length<=max&&x.isWellFormed()&&(!nonempty||!!x.trim());
const stamp=x=>text(x,40,true)&&Number.isFinite(Date.parse(x));
export function validDesignCase(c){
 try{if(JSON.stringify(c).length>50000)return false}catch{return false}
 if(!c||!id(c.id)||!Number.isSafeInteger(c.revision)||c.revision<1||!text(c.title,150,true)||!text(c.description,12000,true))return false;
 for(const list of [c.questions,c.criteria]){if(!Array.isArray(list)||list.length<1||list.length>10)return false;const keys=new Set();for(const entry of list){if(!entry||!id(entry.id)||keys.has(entry.id)||!text(entry.text,2000,true))return false;keys.add(entry.id)}}return true;
}
export function validateDesignCases(catalog){if(!catalog||catalog.version!==1||!Array.isArray(catalog.cases)||catalog.cases.length>1000)return ['Некорректный каталог System Design'];const seen=new Set(),errors=[];for(const c of catalog.cases){if(!validDesignCase(c)||seen.has(c.id)){errors.push(`Некорректный кейс: ${c?.id||'?'}`);continue}seen.add(c.id)}return errors}
export function emptyCaseContent(c){return {designId:null,designVersion:null,answers:Object.fromEntries(c.questions.map(q=>[q.id,''])),checks:Object.fromEntries(c.criteria.map(q=>[q.id,null]))}}
export function validCaseContent(c,data,complete=false){
 if(!validDesignCase(c)||!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==4||!['designId','designVersion','answers','checks'].every(k=>Object.hasOwn(data,k)))return false;
 try{if(JSON.stringify(data).length>100000)return false}catch{return false}
 if(data.designId===null?data.designVersion!==null:(!uuid(data.designId)||!Number.isSafeInteger(data.designVersion)||data.designVersion<1))return false;
 for(const [field,list,check] of [['answers',c.questions,false],['checks',c.criteria,true]]){const values=data[field];if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).length!==list.length)return false;for(const q of list){if(!Object.hasOwn(values,q.id))return false;const v=values[q.id];if(check){if(![true,false,null].includes(v)||(complete&&v===null))return false}else if(!text(v,4000,complete))return false}}
 return !complete||data.designId!==null;
}
export function validCaseDraft(row){try{if(!id(row.case_id)||!text(row.case_snapshot,50000,true)||!text(row.content,100000,true)||!Number.isSafeInteger(row.version)||row.version<1||!stamp(row.updated))return false;const c=JSON.parse(row.case_snapshot),data=JSON.parse(row.content);return c.id===row.case_id&&validCaseContent(c,data)}catch{return false}}
export function validCaseAttempt(row){try{if(!uuid(row.id)||!id(row.case_id)||!text(row.case_snapshot,50000,true)||!text(row.content,100000,true)||!text(row.design_title,100,true)||!text(row.diagram,200000,true)||!Number.isSafeInteger(row.draft_version)||row.draft_version<1||!stamp(row.created))return false;const c=JSON.parse(row.case_snapshot),content=JSON.parse(row.content),diagram=JSON.parse(row.diagram);return c.id===row.case_id&&validCaseContent(c,content,true)&&!validateDesign(row.design_title,diagram)}catch{return false}}
