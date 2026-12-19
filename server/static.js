import {readFileSync,realpathSync,statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Anchored to the installation, independent of the shell's working directory.
export const defaultStaticDir=fileURLToPath(new URL('../dist/',import.meta.url));
export function isWithin(root,file,paths=path){
 const relative=paths.relative(root,file);
 return relative===''||(!paths.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+paths.sep));
}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2','.wasm':'application/wasm','.json':'application/json; charset=utf-8'};
function fail(res,code,message){res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(message)}
export function serveStatic(req,res,pathname,root=defaultStaticDir){
 if(req.method!=='GET'&&req.method!=='HEAD')return fail(res,405,'Метод не поддерживается');
 let decoded;try{decoded=decodeURIComponent(pathname)}catch{return fail(res,400,'Некорректный адрес')}
 // Backslashes and dot segments have different meanings on Windows and POSIX.
 const parts=decoded.split('/');
 if(!decoded.startsWith('/')||decoded.includes('\\')||decoded.includes('\0')||parts.some(part=>part.startsWith('.')||/[<>:"|?*]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))return fail(res,403,'Доступ запрещён');
 let base;try{base=realpathSync(root)}catch{return fail(res,503,'Интерфейс не собран. Выполните npm run build.')}
 const requested=decoded==='/'?'index.html':decoded.slice(1);
 let candidate=path.resolve(base,requested);
 if(!isWithin(base,candidate))return fail(res,403,'Доступ запрещён');
 let real;
 try{real=realpathSync(candidate)}catch(e){
  // Fallback only for document navigation; missing assets must not return index.html.
  if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')return fail(res,500,'Не удалось открыть файл');
  if(path.extname(requested)||!String(req.headers.accept||'').includes('text/html'))return fail(res,404,'Файл не найден');
  try{real=realpathSync(path.join(base,'index.html'))}catch{return fail(res,503,'Интерфейс не собран. Выполните npm run build.')}
 }
 if(!isWithin(base,real))return fail(res,403,'Доступ запрещён');
 try{
  if(!statSync(real).isFile())return fail(res,404,'Файл не найден');
  const data=readFileSync(real);
  res.writeHead(200,{'Content-Type':types[path.extname(real).toLowerCase()]||'application/octet-stream','Content-Length':data.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:data);
 }catch{return fail(res,500,'Не удалось прочитать файл')}
}
