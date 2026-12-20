export function downloadNote(lesson,text){
 const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
 try{const a=document.createElement('a');a.href=url;a.download=`academy-note-${lesson}.txt`;a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
export async function readNoteFile(file){
 if(file.size>400000)throw new Error('Файл слишком большой: не более 400 000 байт.');
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/^\uFEFF/,'')}catch{throw new Error('Не удалось прочитать файл как UTF-8.')}
 if(text.length>100000)throw new Error('Заметка может содержать не более 100 000 символов.');
 return text;
}
