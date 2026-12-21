import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {dirname,resolve,join,relative,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const APP_ROOT=fileURLToPath(new URL('../',import.meta.url));
// Все данные и журналы живут рядом с программой, в папке установщика:
// установленная переносимая программа хранит их в <папка установщика>/data,
// запуск из исходников — в data/ каталога программы. ACADEMY_DATA_DIR всегда
// выигрывает и позволяет явно указать другое место.
export function defaultDataDirectory(env=process.env,root=APP_ROOT){
 if(env.ACADEMY_DATA_DIR)return resolve(env.ACADEMY_DATA_DIR);
 const base=resolve(root);
 if(existsSync(join(base,'portable.json')))return resolve(join(dirname(base),'data'));
 return resolve(join(base,'data'));
}
// A compatibility fingerprint, not authentication, a signature, or a security boundary.
export function instanceIdentity({root=APP_ROOT,dataDirectory,nodePath=process.execPath,nodeVersion=process.versions.node,architecture=process.arch}={}){
 const base=realpathSync(root),hash=createHash('sha256');
 const resolvedDataDirectory=dataDirectory?resolve(dataDirectory):defaultDataDirectory(process.env,base);
 const frame=(kind,name,bytes)=>{const label=Buffer.from(`${kind}:${name}`,'utf8');hash.update(`${label.length}:${bytes.length}:`);hash.update(label);hash.update(bytes)};
 for(const [name,value] of Object.entries({root:base,data:resolvedDataDirectory,node:realpathSync(nodePath),version:nodeVersion,architecture}))frame('config',name,Buffer.from(value,'utf8'));
 const visit=target=>{
  const name=relative(base,target).split(sep).join('/');let stat;
  try{stat=lstatSync(target)}catch(e){if(e.code==='ENOENT'){frame('missing',name,Buffer.alloc(0));return}throw e}
  if(stat.isSymbolicLink())throw Error(`Ссылка в файлах приложения: ${name}`);
  if(stat.isDirectory()){frame('directory',name,Buffer.alloc(0));for(const entry of readdirSync(target).sort())visit(join(target,entry));return}
  if(!stat.isFile()||stat.size>64*1024*1024)throw Error(`Неподдерживаемый файл приложения: ${name}`);
  frame('file',name,readFileSync(target));
 };
 for(const path of ['server','shared','content','dist','src/designMath.js','package.json','package-lock.json'])visit(join(base,path));
 return hash.digest('hex');
}
let main=false;try{main=!!process.argv[1]&&pathToFileURL(realpathSync(resolve(process.argv[1]))).href===import.meta.url}catch{}
if(main){try{console.log(instanceIdentity())}catch(e){console.error('Не удалось определить версию приложения: '+e.message);process.exitCode=1}}
