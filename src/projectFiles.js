import {zipSync} from 'fflate';
import {validateModuleProxy} from '../shared/go-module-proxy.js';
import {validateGoProject,validateGoPath,validateProjectPath,MAX_PROJECT_FILE_BYTES,MAX_PROJECT_FILES,MAX_PROJECT_BYTES} from '../shared/go-projects.js';
export const PROJECT_FILE_FORMAT='go-backend-academy-project',MAX_PROJECT_ARCHIVE_BYTES=13*1024*1024;
const encoder=new TextEncoder();
export function serializeProjectFile(project){
 return JSON.stringify({format:PROJECT_FILE_FORMAT,version:project.moduleProxy?4:project.files.some(f=>/\/go\.(?:mod|sum)$/.test(f.path))?3:project.files.every(f=>validateGoPath(f.path))?1:2,title:project.title,files:project.files.map(({path,content})=>({path,content})),...(project.moduleProxy?{moduleProxy:project.moduleProxy}:{})},null,2);
}
export function parseProjectFile(raw){
 let data;try{data=JSON.parse(raw.replace(/^\uFEFF/,''))}catch{throw new Error('Файл не содержит корректный JSON проекта.')}
 if(!data||typeof data!=='object'||Array.isArray(data)||data.format!==PROJECT_FILE_FORMAT||![1,2,3,4].includes(data.version)||!Array.isArray(data.files))throw new Error('Неподдерживаемый формат или версия файла проекта.');
 if(data.version<4&&Object.hasOwn(data,'moduleProxy'))throw new Error('Файлы proxy требуют версию 4.');
 if(data.version===4&&validateModuleProxy(data.moduleProxy))throw new Error('Некорректные зависимости в файле проекта.');
 if(data.version<3&&data.files.some(f=>typeof f?.path==='string'&&/\/go\.(?:mod|sum)$/.test(f.path)))throw new Error('Вложенные файлы модулей требуют версию 3.');
 if(data.version===1&&!data.files.every(f=>validateGoPath(f?.path)))throw new Error('Версия 1 допускает только файлы .go.');
 const err=validateGoProject(data.title,data.files);if(err)throw new Error(err);
 return {title:data.title,files:data.files.map(({path,content})=>({path,content})),...(data.version===4?{moduleProxy:data.moduleProxy}:{})};
}
async function readText(file,max){
 if(!file||!Number.isSafeInteger(file.size)||file.size<0||file.size>max)throw new Error(`Файл превышает допустимый размер (${max} байт).`);
 let bytes;try{bytes=await file.arrayBuffer()}catch{throw new Error('Не удалось прочитать файл.')}
 if(bytes.byteLength>max)throw new Error(`Файл превышает допустимый размер (${max} байт).`);
 try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}catch{throw new Error('Файл должен содержать корректный UTF-8.')}
}
export async function readProjectFile(file){return parseProjectFile(await readText(file,MAX_PROJECT_ARCHIVE_BYTES))}
export async function readProjectTextFile(file,path){
 if(!validateProjectPath(path))throw new Error('Некорректный путь файла проекта.');
 const content=await readText(file,MAX_PROJECT_FILE_BYTES);
 return {path,content};
}
export async function readProjectGoFile(file,path){
 if(!validateGoPath(path))throw new Error('Некорректный путь Go-файла.');
 const content=await readText(file,MAX_PROJECT_FILE_BYTES);
 if(encoder.encode(content).byteLength>MAX_PROJECT_FILE_BYTES)throw new Error('Файл превышает 50 000 байт UTF-8.');
 return {path,content};
}
export function downloadProjectText(text,name,type){const url=URL.createObjectURL(new Blob([text],{type}));try{const a=document.createElement('a');a.href=url;a.download=name;a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}}

// Browsers provide paths relative to the chosen root, never absolute host paths.
export async function readProjectDirectory(fileList){
 if(!fileList||!Number.isSafeInteger(fileList.length)||fileList.length<1||fileList.length>5000)throw Error('Выберите непустую папку (не более 5000 файлов).');
 let root=null,total=0;const candidates=[],skipped=[];
 for(const f of fileList){
  const raw=f?.webkitRelativePath;
  if(typeof raw!=='string'||raw.length>4096||!raw.isWellFormed()||raw.includes('\\')||raw.includes('\0'))throw Error('Браузер не предоставил корректные относительные пути папки.');
  const parts=raw.split('/');if(parts.length<2||parts.some(x=>!x||x==='.'||x==='..'))throw Error('Некорректный относительный путь файла.');
  if(root===null)root=parts[0];else if(root!==parts[0])throw Error('Файлы должны относиться к одной папке.');
  const path=parts.slice(1).join('/');
  if(!validateProjectPath(path)){skipped.push(path);continue}
  if(!Number.isSafeInteger(f.size)||f.size<0||f.size>MAX_PROJECT_FILE_BYTES)throw Error('Файл '+JSON.stringify(path)+' превышает 50 000 байт или имеет неизвестный размер.');
  total+=f.size;if(total>MAX_PROJECT_BYTES)throw Error('Содержимое проекта превышает 100 000 байт UTF-8.');
  candidates.push({file:f,path});if(candidates.length>MAX_PROJECT_FILES)throw Error('В проекте должно быть не более 40 файлов.');
 }
 const title=root.trim(),skeleton=candidates.map(({path})=>({path,content:''}));
 const preliminary=validateGoProject(title,skeleton);if(preliminary)throw Error(preliminary);
 const files=[];for(const {file,path} of candidates)files.push(await readProjectTextFile(file,path));
 const error=validateGoProject(title,files);if(error)throw Error(error);
 return {title,files,skipped};
}

// ZIP is a source-code export, not an application backup or a dependency cache.
export function createProjectSourceZip(project){
 const error=validateGoProject(project?.title,project?.files);if(error)throw Error(error);
 const entries=Object.create(null);for(const {path,content} of project.files)entries[path]=encoder.encode(content);
 return zipSync(entries,{level:6,mtime:new Date(2000,0,1)});
}
export function downloadProjectSourceZip(project){
 const data=createProjectSourceZip(project);const url=URL.createObjectURL(new Blob([data],{type:'application/zip'}));
 try{const a=document.createElement('a');a.href=url;a.download='academy-go-source.zip';a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
