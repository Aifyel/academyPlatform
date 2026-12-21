import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {resolve,join,relative,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const APP_ROOT=fileURLToPath(new URL('../',import.meta.url));
export function defaultDataDirectory(env=process.env){return resolve(env.ACADEMY_DATA_DIR||join(env.LOCALAPPDATA||join(homedir(),'.local','share'),'GoBackendAcademy'))}
// A compatibility fingerprint, not authentication, a signature, or a security boundary.
export function instanceIdentity({root=APP_ROOT,dataDirectory=defaultDataDirectory(),nodePath=process.execPath,nodeVersion=process.versions.node,architecture=process.arch}={}){
 const base=realpathSync(root),hash=createHash('sha256');
 const frame=(kind,name,bytes)=>{const label=Buffer.from(`${kind}:${name}`,'utf8');hash.update(`${label.length}:${bytes.length}:`);hash.update(label);hash.update(bytes)};
 for(const [name,value] of Object.entries({root:base,data:resolve(dataDirectory),node:realpathSync(nodePath),version:nodeVersion,architecture}))frame('config',name,Buffer.from(value,'utf8'));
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
