import {validProxyPath} from './go-module-proxy.js';
export const MAX_DOWNLOAD_MODULES=40;
const hash=/^h1:([A-Za-z0-9+/]{43})=$/, alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const version=/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?(?:\+incompatible)?$/;
function escapeModule(v){return v.replace(/[A-Z]/g,c=>'!'+c.toLowerCase())}
export function moduleDownloadPlan(text){
 if(typeof text!=='string'||!text.isWellFormed()||new TextEncoder().encode(text).length>50000)throw Error('Некорректный или слишком большой go.sum.');
 const entries=new Map();let skipped=0;
 for(const line of text.split(/\r?\n/)){
  if(!line.trim())continue;const parts=line.trim().split(/\s+/);if(parts.length!==3)throw Error('Некорректная строка go.sum.');
  const [name,raw,sum]=parts,isMod=raw.endsWith('/go.mod'),ver=isMod?raw.slice(0,-7):raw,match=hash.exec(sum);
  if(!match||alphabet.indexOf(match[1].at(-1))%4!==0)throw Error('Ожидается контрольная сумма h1 в go.sum.');
  if(!version.test(ver)||!name.includes('.')||name.includes('!')||!/^[-A-Za-z0-9._~+]+(?:\/[-A-Za-z0-9._~+]+)*$/.test(name)||!validProxyPath(`${escapeModule(name)}/@v/${escapeModule(ver)}.zip`))throw Error('Недопустимый путь или версия модуля в go.sum.');
  const key=name+'@'+ver,previous=entries.get(key)||{name,version:ver,escaped:escapeModule(name),escapedVersion:escapeModule(ver)};const prop=isMod?'modSum':'zipSum';if(previous[prop]&&previous[prop]!==sum)throw Error('В go.sum найдены противоречащие контрольные суммы.');previous[prop]=sum;entries.set(key,previous);
 }
 const modules=[];for(const entry of entries.values()){if(!entry.modSum||!entry.zipSum){skipped++;continue}modules.push(entry)}
 modules.sort((a,b)=>a.escaped<b.escaped?-1:a.escaped>b.escaped?1:a.version<b.version?-1:a.version>b.version?1:0);
 if(!modules.length)throw Error('В go.sum нет модулей с обеими контрольными суммами.');if(modules.length>MAX_DOWNLOAD_MODULES)throw Error('В go.sum слишком много модулей для одной загрузки (не более 40).');
 const paths=new Set();for(const m of modules){const p=(m.escaped+'/@v/'+m.escapedVersion).toLowerCase();if(paths.has(p))throw Error('Пути модулей конфликтуют без учёта регистра.');paths.add(p)}
 return {modules,skipped};
}
