export const MAX_GO_PROJECTS=100,MAX_PROJECT_FILES=40,MAX_PROJECT_BYTES=100000,MAX_PROJECT_FILE_BYTES=50000;
const encoder=new TextEncoder(),reserved=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
function validProjectPath(path,goOnly){
 if(typeof path!=='string'||path.length>160||path.length<4||path.includes('\\'))return false;
 const parts=path.split('/');if(parts.length>6||parts.some(x=>!x||x.length>64||reserved.test(x)))return false;
 if(!parts.slice(0,-1).every(x=>/^[A-Za-z_][A-Za-z0-9_-]*$/.test(x)))return false;
 const name=parts.at(-1);
 return goOnly?/^[A-Za-z_][A-Za-z0-9_-]*\.go$/.test(name):((name==='go.mod'||name==='go.sum')||/^[A-Za-z_][A-Za-z0-9_-]*\.go$/.test(name)||/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(?:sql|json|ya?ml|txt|md|html|css|tmpl)$/.test(name));
}
export function validateGoPath(path){return validProjectPath(path,true)}
export function validateProjectPath(path){return validProjectPath(path,false)}

export function validateGoProject(title,files){
 if(typeof title!=='string'||!title.trim()||title.length>100||!title.isWellFormed())return 'Укажите название проекта (до 100 символов).';
 if(!Array.isArray(files)||files.length<1||files.length>MAX_PROJECT_FILES)return 'В проекте должно быть от 1 до 40 файлов.';
 const seen=new Set();let total=0;
 for(const file of files){if(!file||typeof file!=='object'||Array.isArray(file)||!validateProjectPath(file.path)||typeof file.content!=='string'||!file.content.isWellFormed())return 'Некорректный путь или содержимое файла.';const key=file.path.toLowerCase();if(seen.has(key))return 'Пути файлов не должны совпадать с учётом регистра Windows.';seen.add(key);const bytes=encoder.encode(file.content).length;if(bytes>MAX_PROJECT_FILE_BYTES)return 'Файл превышает 50 000 байт UTF-8.';total+=bytes;if(total>MAX_PROJECT_BYTES)return 'Содержимое проекта превышает 100 000 байт UTF-8.'}
 if(!files.some(f=>validateGoPath(f.path)))return 'В проекте нужен хотя бы один файл .go.';
 return null;
}
// Targets are derived only from the validated project's existing Go files.
export function projectRunTargets(files){
 const targets=new Set(['.']);
 if(!Array.isArray(files))return ['.'];
 const nestedModules=files.filter(f=>typeof f?.path==='string'&&f.path.endsWith('/go.mod')&&validateProjectPath(f.path)).map(f=>f.path.slice(0,-7));
 for(const f of files){if(!validateGoPath(f?.path)||nestedModules.some(dir=>f.path.startsWith(dir+'/')))continue;const pos=f.path.lastIndexOf('/');if(pos>0)targets.add('./'+f.path.slice(0,pos))}
 return [...targets].sort((a,b)=>a==='.'?-1:b==='.'?1:a.localeCompare(b,'en'));
}
export function validProjectRunTarget(target,files){return typeof target==='string'&&projectRunTargets(files).includes(target)}
