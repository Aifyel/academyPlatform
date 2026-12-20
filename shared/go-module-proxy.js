// An explicitly supplied offline GOPROXY file tree; not a package registry.
export const MAX_PROXY_FILES=512,MAX_PROXY_BYTES=8*1024*1024,MAX_PROXY_FILE_BYTES=5*1024*1024,MAX_PROXY_HISTORY_BYTES=12*1024*1024,MAX_PROJECT_PROXY_BYTES=12*1024*1024;
const reserved=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
export function validProxyPath(path){
 if(typeof path!=='string'||path.length>600||path.includes('\\')||!path.isWellFormed())return false;
 const parts=path.split('/');if(parts.length<3||parts.length>20||parts.at(-2)!=='@v')return false;
 if(parts.slice(0,-2).some(x=>!x||x.length>120||!/^[-A-Za-z0-9_!~+.]+$/.test(x)||x==='.'||x==='..'||x.endsWith('.')||reserved.test(x)))return false;
 const name=parts.at(-1);return name.length<=150&&(name==='list'||(/^v[-A-Za-z0-9_!~+.]+\.(?:mod|info|zip)$/.test(name)&&!name.includes('..')&&!reserved.test(name)));
}
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64Size(value){
 if(typeof value!=='string'||value.length>Math.ceil(MAX_PROXY_FILE_BYTES/3)*4||value.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))return -1;
 if(value.endsWith('==')&&(alphabet.indexOf(value.at(-3))&15)!==0)return -1;
 if(value.endsWith('=')&&!value.endsWith('==')&&(alphabet.indexOf(value.at(-2))&3)!==0)return -1;
 return value.length/4*3-(value.endsWith('==')?2:value.endsWith('=')?1:0);
}
export function validateModuleProxy(proxy){
 if(!proxy||typeof proxy!=='object'||Array.isArray(proxy)||Object.keys(proxy).sort().join(',')!=='files,version'||proxy.version!==1||!Array.isArray(proxy.files)||proxy.files.length<1||proxy.files.length>MAX_PROXY_FILES)return 'Некорректный набор файлов локального Go proxy.';
 let total=0;const seen=new Set(),dirs=new Map();
 for(const f of proxy.files){if(!f||typeof f!=='object'||Array.isArray(f)||Object.keys(f).sort().join(',')!=='data,path'||!validProxyPath(f.path))return 'Недопустимый путь в локальном Go proxy.';const n=base64Size(f.data);if(n<0||n>MAX_PROXY_FILE_BYTES||(total+=n)>MAX_PROXY_BYTES)return 'Недопустимое содержимое или размер локального Go proxy.';const key=f.path.toLowerCase();if(seen.has(key))return 'Повторяющиеся пути локального Go proxy.';seen.add(key);
  const parts=f.path.split('/');let dir='';for(const part of parts.slice(0,-1)){dir+=(dir?'/':'')+part;const folded=dir.toLowerCase(),prior=dirs.get(folded);if(prior&&prior!==dir)return 'Регистр каталогов локального Go proxy неоднозначен.';dirs.set(folded,dir)}
 }
 return null;
}
