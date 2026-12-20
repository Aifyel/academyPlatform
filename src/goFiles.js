export const GO_MAX_BYTES=100000;
export const goBytes=code=>new TextEncoder().encode(code).length;
export function downloadGo(code,name='solution.go'){
 const url=URL.createObjectURL(new Blob([code],{type:'text/plain;charset=utf-8'}));
 try{const a=document.createElement('a');a.href=url;a.download=name;a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
export async function readGoFile(file){
 if(file.size>GO_MAX_BYTES)throw new Error('Файл превышает 100 000 байт.');
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/^\uFEFF/,'')}catch{throw new Error('Не удалось прочитать файл как UTF-8.')}
 if(goBytes(text)>GO_MAX_BYTES)throw new Error('Код превышает 100 000 байт UTF-8.');return text;
}
