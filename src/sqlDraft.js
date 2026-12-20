export const SQL_START="SELECT u.name, o.total, o.status\nFROM users AS u\nJOIN orders AS o ON o.user_id = u.id\nORDER BY o.total DESC;";
const KEY='academy.sql.draft.v1';
export function readSqlDraft(){
 try{const raw=window.sessionStorage.getItem(KEY);if(raw===null)return {query:SQL_START,status:'ready',canWrite:true};let data;try{data=JSON.parse(raw)}catch{return {query:SQL_START,status:'incompatible',raw,canWrite:false}};if(data?.version!==1||typeof data.query!=='string'||data.query.length>10000)return {query:SQL_START,status:'incompatible',raw,canWrite:false};return {query:data.query,status:'ready',canWrite:true}}
 catch{return {query:SQL_START,status:'unavailable',canWrite:false}}
}
export function writeSqlDraft(query){try{window.sessionStorage.setItem(KEY,JSON.stringify({version:1,query}));return true}catch{return false}}
export function clearSqlDraft(){try{window.sessionStorage.removeItem(KEY);return true}catch{return false}}
export function downloadSql(text,name='query.sql'){const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));try{const link=document.createElement('a');link.href=url;link.download=name;link.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}}
export async function readSqlFile(file){
 if(file.size>40000)throw new Error('Файл слишком большой: максимум 40 000 байт.');
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/^\uFEFF/,'')}catch{throw new Error('Не удалось прочитать файл как UTF-8.')}
 if(text.length>10000)throw new Error('Запрос должен содержать не более 10 000 символов.');return text;
}
