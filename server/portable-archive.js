// Packs a verified portable delivery into a single ZIP archive for
// distribution. The delivery layout keeps installation and runtime apart:
//
//   Start-Academy.cmd          single entry point in the unpacked folder
//   installer/                 everything needed to install, check and update
//   program/                   the runtime payload installed verbatim
//
// The installer (installer/Install-Academy.ps1) unpacks the archive on a
// clean Windows machine without Node.js, verifies program/ and installs only
// that folder. Packing happens through a temporary file and an atomic
// rename; a directory that still carries BUILD_INCOMPLETE.txt is refused.
// Called without installerDir, the packer keeps the legacy flat layout
// (program files at the archive root) for older callers.
import {Zip,ZipDeflate,ZipPassThrough} from 'fflate';
import {createReadStream,createWriteStream,existsSync,lstatSync,mkdirSync,readdirSync,renameSync,rmSync,statSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';

const STORE_ONLY=new Set(['runtime/node.exe','program/runtime/node.exe']);
// Root entry point of the unpacked delivery: launches the already installed
// default program when present, otherwise runs the installer (which installs
// into the sibling GoBackendAcademy folder and launches it with -Launch).
export const DELIVERY_START_CMD='@echo off\r\nif exist "%~dp0GoBackendAcademy\\Start-Academy.cmd" goto installed\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\\Install-Academy.ps1" -Launch %*\r\ngoto done\r\n:installed\r\ncall "%~dp0GoBackendAcademy\\Start-Academy.cmd" %*\r\n:done\r\nif errorlevel 1 pause\r\n';
function collectFiles(root,prefix=''){
 const files=[];
 const walk=(dir)=>{
  for(const name of readdirSync(dir).sort()){
   const full=join(dir,name),info=lstatSync(full);
   if(info.isSymbolicLink())throw Error(`Символическая ссылка в программе: ${relative(root,full)}`);
   if(info.isDirectory())walk(full);
   else if(info.isFile())files.push({full,name:prefix+relative(root,full).split(sep).join('/')});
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
function feedZipText(entry,text){
 try{entry.push(new TextEncoder().encode(text),true);return Promise.resolve()}catch(e){return Promise.reject(e)}
}
// Packs `programDir` (a finished assembly) into `archivePath`. With
// `installerDir`, the delivery layout above is produced; without it, the
// legacy flat layout. The runtime executable is stored uncompressed (it is
// already compressed); everything else uses the configured deflate level.
export async function packPortableArchive({programDir,installerDir,archivePath,level=6}={}){
 if(typeof programDir!=='string'||!programDir.trim())throw Error('Укажите каталог программы для упаковки.');
 if(typeof archivePath!=='string'||!archivePath.trim())throw Error('Укажите файл архива.');
 if(!Number.isSafeInteger(level)||level<0||level>9)throw Error('Некорректный уровень сжатия архива.');
 const root=resolve(programDir);
 if(!existsSync(root)||!statSync(root).isDirectory())throw Error('Каталог программы не существует.');
 if(existsSync(join(root,'BUILD_INCOMPLETE.txt')))throw Error('Сборка не завершена (BUILD_INCOMPLETE.txt); упаковка запрещена.');
 if(!existsSync(join(root,'portable.json')))throw Error('В каталоге программы нет portable.json; это не собранная переносимая версия.');
 let installerRoot=null;
 if(installerDir!==undefined&&installerDir!==null){
  if(typeof installerDir!=='string'||!installerDir.trim())throw Error('Укажите каталог установщика для упаковки.');
  installerRoot=resolve(installerDir);
  if(!existsSync(installerRoot)||!statSync(installerRoot).isDirectory())throw Error('Каталог установщика не существует.');
  if(existsSync(join(installerRoot,'BUILD_INCOMPLETE.txt')))throw Error('Сборка не завершена (BUILD_INCOMPLETE.txt); упаковка запрещена.');
  if(!existsSync(join(installerRoot,'Install-Academy.ps1')))throw Error('В каталоге установщика нет Install-Academy.ps1; это не собранная переносимая версия.');
 }
 const target=resolve(archivePath);
 if(target===root||target.startsWith(root+sep))throw Error('Файл архива не должен находиться внутри каталога программы.');
 if(installerRoot&&(target===installerRoot||target.startsWith(installerRoot+sep)))throw Error('Файл архива не должен находиться внутри каталога установщика.');
 const entries=installerRoot
  ? [{text:DELIVERY_START_CMD,name:'Start-Academy.cmd'},...collectFiles(installerRoot,'installer/'),...collectFiles(root,'program/')]
  : collectFiles(root);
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
    for(const item of entries){
     const entry=STORE_ONLY.has(item.name)?new ZipPassThrough(item.name):new ZipDeflate(item.name,{level,mtime:new Date(2000,0,1)});
     zip.add(entry);
     await (item.text!==undefined?feedZipText(entry,item.text):feedZipFile(zip,entry,item.full));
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
 return {archivePath:target,files:entries.length,bytes:statSync(target).size};
}
