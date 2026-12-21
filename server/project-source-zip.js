import yauzl from 'yauzl';
import {validateProjectPath,validateGoProject,MAX_PROJECT_BYTES,MAX_PROJECT_FILES,MAX_PROJECT_FILE_BYTES} from '../shared/go-projects.js';
export const MAX_SOURCE_ZIP_BYTES=2*1024*1024,MAX_SOURCE_ZIP_ENTRIES=1000;
// CRC-32 detects accidental corruption in selected ZIP entries; it is not an authenticity check.
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^(-(c&1)&0xedb88320)}return (c^0xffffffff)>>>0}
export async function readProjectSourceZip(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length>MAX_SOURCE_ZIP_BYTES)throw Error('ZIP превышает ограничение 2 МиБ.');
 const zip=await new Promise((resolve,reject)=>yauzl.fromBuffer(bytes,{lazyEntries:true,strictFileNames:true,validateEntrySizes:true},(e,z)=>e?reject(Error('Некорректный ZIP архив.')):resolve(z)));
 return new Promise((resolve,reject)=>{
  let done=false,stream,total=0,count=0;const files=[],skipped=[],seen=new Set(),filePaths=new Set(),dirPaths=new Set();
  const finish=(err,value)=>{if(done)return;done=true;stream?.destroy();zip.close();err?reject(err):resolve(value)};
  if(zip.entryCount>MAX_SOURCE_ZIP_ENTRIES)return finish(Error('В ZIP слишком много записей.'));
  zip.once('error',()=>finish(Error('Некорректный ZIP архив.')));
  zip.once('end',()=>{const title='Импорт ZIP',err=validateGoProject(title,files);if(err)return finish(Error(err));finish(null,{title,files,skipped})});
  zip.on('entry',entry=>{void (async()=>{
   if(++count>MAX_SOURCE_ZIP_ENTRIES)throw Error('В ZIP слишком много записей.');
   const name=entry.fileName,dir=name.endsWith('/'),plain=dir?name.slice(0,-1):name,parts=plain.split('/');
   if(!plain||name.length>1024||/[\x00-\x1f\x7f\ufffd\\]/u.test(name)||parts.some(p=>!p||p==='.'||p==='..')||/^[A-Za-z]:/.test(name)||name.startsWith('/'))throw Error('Опасный или некорректный путь в ZIP.');
   if((entry.generalPurposeBitFlag&0x800)){try{new TextDecoder('utf-8',{fatal:true}).decode(entry.fileNameRaw)}catch{throw Error('Некорректное имя файла UTF-8 в ZIP.')}}
   const mode=(entry.externalFileAttributes>>>16)&0xf000;if(entry.isEncrypted()||![0,0x8000,0x4000].includes(mode)||(dir&&mode===0x8000)||(!dir&&mode===0x4000))throw Error('Ссылки, зашифрованные или специальные файлы ZIP не поддерживаются.');
   const key=plain.toLowerCase();if(seen.has(key))throw Error('Повторяющиеся пути в ZIP.');seen.add(key);
   for(let i=1;i<parts.length;i++){const parent=parts.slice(0,i).join('/').toLowerCase();if(filePaths.has(parent))throw Error('Файл и каталог ZIP конфликтуют.');dirPaths.add(parent)}
   if(dir){if(filePaths.has(key))throw Error('Файл и каталог ZIP конфликтуют.');dirPaths.add(key);zip.readEntry();return}
   if(dirPaths.has(key))throw Error('Файл и каталог ZIP конфликтуют.');filePaths.add(key);
   if(!validateProjectPath(name)){skipped.push(name);zip.readEntry();return}
   if(files.length>=MAX_PROJECT_FILES||entry.uncompressedSize>MAX_PROJECT_FILE_BYTES||total+entry.uncompressedSize>MAX_PROJECT_BYTES)throw Error('Размер или число файлов проекта превышает ограничение.');
   if(entry.compressionMethod!==0&&entry.compressionMethod!==8)throw Error('Метод сжатия ZIP не поддерживается.');
   stream=await new Promise((ok,no)=>zip.openReadStream(entry,(e,s)=>e?no(Error('Не удалось прочитать запись ZIP.')):ok(s)));
   const chunks=[];let size=0;for await(const chunk of stream){size+=chunk.length;if(size>MAX_PROJECT_FILE_BYTES||total+size>MAX_PROJECT_BYTES)throw Error('Распакованный файл превышает ограничение.');chunks.push(chunk)}stream=null;
   const content=Buffer.concat(chunks,size);if(crc32(content)!==entry.crc32)throw Error('Контрольная сумма ZIP не совпала.');let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(content)}catch{throw Error('Файл проекта должен содержать корректный UTF-8.')}
   total+=size;files.push({path:name,content:text});if(!done)zip.readEntry();
  })().catch(e=>finish(e))});
  zip.readEntry();
 });
}
