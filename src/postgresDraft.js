export const PG_START='SELECT version();';
const QUERY='academy.postgres.query.v1',SESSION='academy.postgres.session.v1';
const tokenPattern=/^pg-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function readPostgresDraft(){try{const raw=window.sessionStorage.getItem(QUERY);if(raw===null)return {query:PG_START,status:'ready',canWrite:true};let value;try{value=JSON.parse(raw)}catch{return {query:PG_START,status:'incompatible',raw,canWrite:false}};if(value?.version!==1||typeof value.query!=='string'||value.query.length>10000)return {query:PG_START,status:'incompatible',raw,canWrite:false};return {query:value.query,status:'ready',canWrite:true}}catch{return {query:PG_START,status:'unavailable',canWrite:false}}}
export function savePostgresDraft(query){try{window.sessionStorage.setItem(QUERY,JSON.stringify({version:1,query}));return true}catch{return false}}
export function clearPostgresDraft(){try{window.sessionStorage.removeItem(QUERY);return true}catch{return false}}
export function readPostgresSession(){try{const token=window.sessionStorage.getItem(SESSION);if(token===null)return {token:null,status:'ready'};if(!tokenPattern.test(token))return {token:null,status:'incompatible'};return {token,status:'ready'}}catch{return {token:null,status:'unavailable'}}}
export function savePostgresSession(token){try{if(token===null)window.sessionStorage.removeItem(SESSION);else window.sessionStorage.setItem(SESSION,token);return true}catch{return false}}
