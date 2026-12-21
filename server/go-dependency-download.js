import https from 'node:https';
import {createHash} from 'node:crypto';
import yauzl from 'yauzl';
import {moduleDownloadPlan} from '../shared/go-sum-plan.js';
import {MAX_PROXY_BYTES,MAX_PROXY_FILE_BYTES,validateModuleProxy} from '../shared/go-module-proxy.js';

// Fixed HTTPS endpoints only. The server never executes downloaded code.
export function allowedDownloadUrl(value,redirect=false){
 let u;try{u=new URL(value)}catch{return false}
 if(u.protocol!=='https:'||u.username||u.password||u.hash||(u.port&&u.port!=='443'))return false;
 if(u.hostname==='proxy.golang.org')return !u.search;
 return redirect&&u.hostname==='storage.googleapis.com'&&u.pathname.startsWith('/proxy-golang-org-prod/');
}
function getOnce(url,{signal,maxBytes}){return new Promise((resolve,reject)=>{
 let done=false,res;const finish=(err,value)=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);err?reject(err):resolve(value)};
 const abort=()=>{res?.destroy();req.destroy();finish(Error('Загрузка отменена.'))};let req;
 if(signal?.aborted)return finish(Error('Загрузка отменена.'));
 try{req=https.get(url,{headers:{'Accept-Encoding':'identity','User-Agent':'GoBackendAcademy/1'},timeout:20000},response=>{
  res=response;if([301,302,303,307,308].includes(response.statusCode)){const location=response.headers.location;response.resume();return finish(null,{redirect:location})}
  if(response.statusCode!==200){response.resume();return finish(Error(`Proxy вернул HTTP ${response.statusCode}.`))}
  if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity'){response.destroy();return finish(Error('Недопустимое сжатие HTTP.'))}
  const declared=response.headers['content-length'];if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes)){response.destroy();return finish(Error('Размер ответа proxy превышает лимит.'))}
  let size=0;const chunks=[];response.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){response.destroy();finish(Error('Размер ответа proxy превышает лимит.'))}else chunks.push(chunk)});
  response.once('end',()=>finish(null,{data:Buffer.concat(chunks,size)}));response.once('error',()=>finish(Error('Ошибка при чтении ответа proxy.')));response.once('aborted',()=>finish(Error('Ответ proxy прерван.')));
 });req.once('timeout',()=>{req.destroy();finish(Error('Превышено время загрузки.'))});req.once('error',()=>finish(Error('Не удалось подключиться к Go proxy.')));signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()}catch{finish(Error('Не удалось подключиться к Go proxy.'))}
})}
export async function downloadFixed(url,{signal,maxBytes}){
 if(!allowedDownloadUrl(url))throw Error('Недопустимый адрес proxy.');
 for(let redirects=0;redirects<=3;redirects++){
  const response=await getOnce(url,{signal,maxBytes});if(response.data)return response.data;
  let next;try{next=new URL(response.redirect,url).href}catch{throw Error('Некорректное перенаправление proxy.')}
  if(!allowedDownloadUrl(next,true))throw Error('Перенаправление на недоверенный адрес запрещено.');url=next;
 }throw Error('Слишком много перенаправлений proxy.');
}
const sha=data=>createHash('sha256').update(data).digest('hex');
const hashList=rows=>'h1:'+createHash('sha256').update(rows.map(([name,digest])=>`${digest}  ${name}\n`).join('')).digest('base64');
export function modHash(bytes){return hashList([['go.mod',sha(bytes)]])}
export async function zipHash(bytes,module,version,{signal,budget={bytes:0,files:0}}={}){
 if(signal?.aborted)throw Error('Загрузка отменена.');
 const zip=await new Promise((resolve,reject)=>yauzl.fromBuffer(bytes,{lazyEntries:true,strictFileNames:true,validateEntrySizes:true},(e,z)=>e?reject(Error('Некорректный ZIP модуля.')):resolve(z)));
 return new Promise((resolve,reject)=>{
  let finished=false,stream;const rows=[],seen=new Set(),prefix=`${module}@${version}/`;
  const finish=(error,value)=>{if(finished)return;finished=true;signal?.removeEventListener('abort',abort);stream?.destroy();zip.close();error?reject(error):resolve(value)};
  const abort=()=>finish(Error('Загрузка отменена.'));signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)return abort();
  zip.once('error',()=>finish(Error('Некорректный ZIP модуля.')));
  zip.once('end',()=>{rows.sort((a,b)=>Buffer.compare(Buffer.from(a[0]),Buffer.from(b[0])));if(!rows.length)return finish(Error('Пустой ZIP модуля.'));finish(null,hashList(rows))});
  zip.on('entry',entry=>{void (async()=>{
   const name=entry.fileName,relative=name.startsWith(prefix)?name.slice(prefix.length):'',mode=(entry.externalFileAttributes>>>16)&0xf000;
   if(!relative||name.length>1024||name.includes('\n')||name.includes('\r')||name.includes('\0')||relative.endsWith('/')||relative.split('/').some(p=>!p||p==='.'||p==='..')||name.includes('\\')||(mode!==0&&mode!==0x8000)||entry.isEncrypted()||(!/^[\x00-\x7f]*$/.test(name)&&!(entry.generalPurposeBitFlag&0x800)))throw Error('Недопустимое содержимое ZIP модуля.');
   const lower=name.toLowerCase();if(seen.has(lower))throw Error('Повторяющиеся имена в ZIP модуля.');seen.add(lower);
   if(++budget.files>5000||(budget.bytes+=entry.uncompressedSize)>32*1024*1024)throw Error('Распакованный ZIP модуля превышает лимит.');
   stream=await new Promise((ok,no)=>zip.openReadStream(entry,(err,s)=>err?no(Error('Не удалось прочитать ZIP модуля.')):ok(s)));
   const hash=createHash('sha256');for await(const chunk of stream){if(signal?.aborted)throw Error('Загрузка отменена.');hash.update(chunk)}stream=null;rows.push([name,hash.digest('hex')]);if(!finished)zip.readEntry();
  })().catch(err=>finish(err))});
  zip.readEntry();
 });
}
export function createGoDependencyDownloader({fetchFile=downloadFixed}={}){
 let busy=false,closed=false,active=null,pending=null;
 return {
  async prepare(sum,{signal}={}){
   const plan=moduleDownloadPlan(sum);if(closed)throw Error('Приложение завершает работу.');if(busy)throw Error('Другая загрузка зависимостей уже выполняется.');
   busy=true;active=new AbortController();const timeout=AbortSignal.timeout(120000),combined=AbortSignal.any([active.signal,timeout,...(signal?[signal]:[])]);
   pending=(async()=>{const files=[],budget={bytes:0,files:0};let total=0;
    for(const m of plan.modules){for(const ext of ['mod','info','zip']){
     if(combined.aborted)throw Error('Загрузка отменена или превысила время.');const path=`${m.escaped}/@v/${m.escapedVersion}.${ext}`;
     const url='https://proxy.golang.org/'+path.split('/').map(encodeURIComponent).join('/');
     const maxBytes=Math.min(MAX_PROXY_FILE_BYTES,MAX_PROXY_BYTES-total,ext==='zip'?MAX_PROXY_FILE_BYTES:65536);if(maxBytes<=0)throw Error('Размер набора зависимостей превышает лимит.');
     const bytes=await fetchFile(url,{signal:combined,maxBytes});if(combined.aborted)throw Error('Загрузка отменена или превысила время.');if(!Buffer.isBuffer(bytes)||bytes.length>maxBytes)throw Error('Некорректный ответ proxy.');total+=bytes.length;
     if(ext==='mod'&&modHash(bytes)!==m.modSum)throw Error(`Контрольная сумма go.mod не совпала: ${m.name} ${m.version}.`);
     if(ext==='zip'&&await zipHash(bytes,m.name,m.version,{signal:combined,budget})!==m.zipSum)throw Error(`Контрольная сумма ZIP не совпала: ${m.name} ${m.version}.`);
     if(ext==='info'){let info;try{info=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw Error('Некорректные сведения о версии модуля.')}if(info?.Version!==m.version)throw Error('Версия ответа proxy не совпадает с запрошенной.')}
     files.push({path,data:bytes.toString('base64')});
    }}
    if(combined.aborted)throw Error('Загрузка отменена или превысила время.');const proxy={version:1,files};const error=validateModuleProxy(proxy);if(error)throw Error(error);return {proxy,modules:plan.modules.length,skipped:plan.skipped,total};
   })();try{return await pending}finally{pending=null;active=null;busy=false}
  },
  async close(){closed=true;active?.abort();if(pending)try{await pending}catch{}}
 };
}
