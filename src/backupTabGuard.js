// Cooperative notifications are complemented by a server-side generation check.
const CHANNEL='academy.backup-import.v1',KEY='academy.backup-import.signal.v1',EVENT='academy-backup-import-start';
const GENERATION=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const tabIds=new WeakMap();
function tabId(win){if(!tabIds.has(win))tabIds.set(win,Math.random().toString(36).slice(2)+Date.now().toString(36));return tabIds.get(win)}
const valid=value=>value?.type==='import-start'&&value.version===1&&typeof value.sender==='string';
export function announceBackupImport(win=window){
 const message={type:'import-start',version:1,sender:tabId(win),nonce:Math.random().toString(36).slice(2)+Date.now().toString(36)};
 try{const channel=new win.BroadcastChannel(CHANNEL);channel.postMessage(message);channel.close()}catch{}
 try{win.localStorage.setItem(KEY,JSON.stringify(message))}catch{}
}
export function installBackupTabGuard(win=window){
 let frozen=false,channel;
 const freeze=()=>{if(frozen)return;frozen=true;win.dispatchEvent(new win.Event(EVENT))};
 const mark=message=>{if(valid(message)&&message.sender!==tabId(win))freeze()};
 try{channel=new win.BroadcastChannel(CHANNEL);channel.addEventListener('message',e=>mark(e.data))}catch{}
 const storage=e=>{if(e.key!==KEY||!e.newValue)return;try{mark(JSON.parse(e.newValue))}catch{}};
 win.addEventListener('storage',storage);
 const original=win.fetch;
 // Capture the generation before any application data is loaded, never after an import.
 const ready=Promise.resolve().then(()=>original.call(win,'/api/backup/generation')).then(async response=>{
  if(!response.ok)throw Error('Не удалось проверить версию данных. Обновите страницу после завершения других операций.');
  const data=await response.json();if(!GENERATION.test(data?.generation||''))throw Error('Не удалось проверить версию данных. Обновите страницу.');return {generation:data.generation};
 }).catch(()=>({error:'Не удалось проверить версию данных. Обновите страницу после завершения других операций.'}));
 const blocked=()=>new Error('Данные могли измениться при импорте. Сохранение заблокировано: выгрузите несохранённые данные и обновите страницу после завершения импорта.');
 const guarded=function(input,init){
  let url,method;try{url=new URL(typeof input==='string'||input instanceof URL?input:input.url,win.location.href);method=(init?.method||input?.method||'GET').toUpperCase()}catch{return original.call(win,input,init)}
  if(url.origin!==win.location.origin||!url.pathname.startsWith('/api/')||url.pathname==='/api/application/shutdown')return original.call(win,input,init);
  const write=!['GET','HEAD','OPTIONS'].includes(method);
  if(frozen&&write)return Promise.reject(blocked());
  return ready.then(async state=>{
   if(state.error)throw Error(state.error);if(frozen&&write)throw blocked();
   const headers=new (win.Headers||Headers)(init?.headers||input?.headers);headers.set('X-Academy-Data-Generation',state.generation);
   const response=await original.call(win,input,{...init,headers});
   if(response.headers?.get('X-Academy-Stale-Data')==='1')freeze();
   return response;
  });
 };
 win.fetch=guarded;
 return {isFrozen:()=>frozen,event:EVENT,dispose(){channel?.close();win.removeEventListener('storage',storage);if(win.fetch===guarded)win.fetch=original}};
}
