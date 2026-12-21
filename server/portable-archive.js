// Packs one verified portable program directory into a single ZIP archive for
// distribution. The installer (Install-Academy.ps1) unpacks it on a clean
// Windows machine without Node.js, so the archive holds the program files at
// its root. Packing happens through a temporary file and an atomic rename;
// a program directory that still carries BUILD_INCOMPLETE.txt is refused.
import {Zip,ZipDeflate,ZipPassThrough} from 'fflate';
import {createReadStream,createWriteStream,existsSync,lstatSync,mkdirSync,readdirSync,renameSync,rmSync,statSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';

const STORE_ONLY=new Set(['runtime/node.exe']);
function collectFiles(root){
 const files=[];
 const walk=(dir)=>{
  for(const name of readdirSync(dir).sort()){
   const full=join(dir,name),info=lstatSync(full);
   if(info.isSymbolicLink())throw Error(`Символическая ссылка в программе: ${relative(root,full)}`);
   if(info.isDirectory())walk(full);
   else if(info.isFile())files.push(full);
   else throw Error(`Неподдерживаемый файл в программе: ${relative(root,full)}`);
  }
 };
 walk(root);
 return files;
}
function feedZipFile(zip,entry,fullPath){
 return new Promise((resolvePromise,reject)=>{
  const stream=createReadStream(fullPath);
  stream.on('error',reject);
  stream.on('data',chunk=>{try{entry.push(chunk,false)}catch(e){reject(e)}});
  stream.on('end',()=>{try{entry.push(new Uint8Array(0),true);resolvePromise()}catch(e){reject(e)}});
 });
}
// Packs `programDir` (a finished assembly) into `archivePath`.
// The runtime executable is stored uncompressed (it is already compressed);
// everything else uses the configured deflate level.
export async function packPortableArchive({programDir,archivePath,level=6}={}){
 if(typeof programDir!=='string'||!programDir.trim())throw Error('Укажите каталог программы для упаковки.');
 if(typeof archivePath!=='string'||!archivePath.trim())throw Error('Укажите файл архива.');
 if(!Number.isSafeInteger(level)||level<0||level>9)throw Error('Некорректный уровень сжатия архива.');
 const root=resolve(programDir);
 if(!existsSync(root)||!statSync(root).isDirectory())throw Error('Каталог программы не существует.');
 if(existsSync(join(root,'BUILD_INCOMPLETE.txt')))throw Error('Сборка не завершена (BUILD_INCOMPLETE.txt); упаковка запрещена.');
 if(!existsSync(join(root,'portable.json')))throw Error('В каталоге программы нет portable.json; это не собранная переносимая версия.');
 const target=resolve(archivePath);
 if(target===root||target.startsWith(root+sep))throw Error('Файл архива не должен находиться внутри каталога программы.');
 const files=collectFiles(root);
 mkdirSync(dirname(target),{recursive:true});
 const temporary=`${target}.tmp`;
 const out=createWriteStream(temporary,{flags:'wx'});
 try{
  await new Promise((resolvePromise,reject)=>{
   const zip=new Zip((err,chunk,final)=>{
    if(err)return reject(err);
    if(chunk&&chunk.length)out.write(chunk);
    if(final)resolvePromise();
   });
   out.on('error',reject);
   (async()=>{
    for(const full of files){
     const name=relative(root,full).split(sep).join('/');
     const entry=STORE_ONLY.has(name)?new ZipPassThrough(name):new ZipDeflate(name,{level,mtime:new Date(2000,0,1)});
     zip.add(entry);
     await feedZipFile(zip,entry,full);
    }
    zip.end();
   })().catch(reject);
  });
  await new Promise((resolvePromise,reject)=>{out.end(err=>err?reject(err):resolvePromise())});
 }catch(e){
  out.destroy();
  try{rmSync(temporary,{force:true})}catch{}
  throw e;
 }
 renameSync(temporary,target);
 return {archivePath:target,files:files.length,bytes:statSync(target).size};
}
