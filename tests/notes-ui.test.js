import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup,act}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const NotesLibrary=(await vite.ssrLoadModule('/src/NotesLibrary.jsx')).default;
const NoteEditor=(await vite.ssrLoadModule('/src/NoteEditor.jsx')).default;
const {readNoteFile}=await vite.ssrLoadModule('/src/noteFiles.js');
after(async()=>{cleanup();await vite.close();dom.window.close()});
const catalog={modules:[{id:'one',title:'Первый'},{id:'two',title:'Второй'}],lessons:[{id:'a',title:'Функции',module:'one'},{id:'b',title:'Срезы',module:'two'}]};
const rows=[{lesson:'a',text:'Текст про ФУНКЦИИ',updated:'2026-01-01T00:00:00.000Z'},{lesson:'b',text:'Общая память',updated:'2026-02-01T00:00:00.000Z'}];
const reply=(data,ok=true)=>({ok,json:async()=>data});

test('library searches text and title, filters modules and opens the selected note',async()=>{
 let opened;globalThis.fetch=async()=>reply(rows);render(React.createElement(NotesLibrary,{catalog,onOpen:id=>opened=id,onDirtyChange:()=>{}}));
 await screen.findByText('Функции');fireEvent.change(screen.getByLabelText(/Поиск по/),{target:{value:'память'}});assert.equal(screen.queryByText('Функции'),null);assert.ok(screen.getByText('Срезы'));
 fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'one'}});assert.ok(screen.getByText('По выбранным условиям заметок нет.'));
 fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'all'}});fireEvent.click(screen.getByText('Открыть заметку'));assert.equal(opened,'b');cleanup();
});

test('stale clear retains displayed text and refresh reveals other writer',async()=>{
 let remote=[rows[0]],writes=[];globalThis.confirm=()=>true;globalThis.fetch=async(_url,opts)=>{if(opts.method==='GET')return reply(remote);writes.push(JSON.parse(opts.body));return reply({error:'Заметка изменилась'},false)};
 render(React.createElement(NotesLibrary,{catalog,onOpen:()=>{},onDirtyChange:()=>{}}));await screen.findByText('Функции');remote=[{...rows[0],text:'Другая версия',updated:'2026-03-01T00:00:00.000Z'}];
 fireEvent.click(screen.getByText('Очистить'));await screen.findByText(/Очистка не подтверждена/);assert.equal(writes[0].expectedUpdated,rows[0].updated);assert.ok(screen.getByText('Текст про ФУНКЦИИ'));
 fireEvent.click(screen.getByText('Обновить'));await screen.findByText('Другая версия');cleanup();
});

test('note file validation checks UTF-8 and size',async()=>{
 const bytes=new TextEncoder().encode('Привет 🌍');assert.equal(await readNoteFile({size:bytes.length,arrayBuffer:async()=>bytes}), 'Привет 🌍');
 await assert.rejects(readNoteFile({size:400001}),/слишком большой/);await assert.rejects(readNoteFile({size:1,arrayBuffer:async()=>new Uint8Array([255])}),/UTF-8/);
 const large=new TextEncoder().encode('a'.repeat(100001));await assert.rejects(readNoteFile({size:large.length,arrayBuffer:async()=>large}),/100 000/);
});

test('editor imports text only after confirmation and preserves it when save fails',async()=>{
 let expected;globalThis.confirm=()=>true;globalThis.fetch=async(_url,opts)=>{if(opts.method==='GET')return reply({text:'Сохранённое',updated:'2026-01-01T00:00:00.000Z'});expected=JSON.parse(opts.body);return reply({error:'Конфликт'},false)};
 render(React.createElement(NoteEditor,{lesson:'a',onDirtyChange:()=>{}}));const textarea=await screen.findByLabelText('Текст заметки');await waitFor(()=>assert.equal(textarea.value,'Сохранённое'));
 const data=new TextEncoder().encode('Новый текст');fireEvent.change(screen.getByLabelText('Загрузить TXT'),{target:{files:[{size:data.length,arrayBuffer:async()=>data}]}});await waitFor(()=>assert.equal(textarea.value,'Новый текст'));
 fireEvent.click(screen.getByText('Сохранить заметку'));await screen.findByText(/Сохранение не подтверждено/);assert.equal(textarea.value,'Новый текст');assert.equal(expected.expectedUpdated,'2026-01-01T00:00:00.000Z');cleanup();
});

test('editor ignores late saves after unmount and informs parent while saving',async()=>{
 let resolve,flags=[];globalThis.fetch=async(_url,opts)=>opts.method==='GET'?reply({text:'',updated:null}):new Promise(r=>resolve=r);
 const view=render(React.createElement(NoteEditor,{lesson:'a',onDirtyChange:v=>flags.push(v)}));const textarea=await screen.findByLabelText('Текст заметки');fireEvent.change(textarea,{target:{value:'черновик'}});fireEvent.click(screen.getByText('Сохранить заметку'));assert.equal(flags.at(-1),true);view.unmount();await act(async()=>resolve(reply({updated:'2026-01-01T00:00:00.000Z'})));cleanup();
});

test('library retries failed load and clear requires confirmation',async()=>{
 let gets=0,writes=0;globalThis.confirm=()=>false;globalThis.fetch=async(_url,opts)=>{if(opts.method==='GET'){if(++gets===1)throw Error('offline');return reply([rows[0]])}writes++;return reply({updated:'new'})};
 render(React.createElement(NotesLibrary,{catalog,onOpen:()=>{},onDirtyChange:()=>{}}));await screen.findByText(/Не удалось загрузить заметки/);fireEvent.click(screen.getByText('Обновить'));await screen.findByText('Функции');fireEvent.click(screen.getByText('Очистить'));assert.equal(writes,0);globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Очистить'));await screen.findByText('Сохранённых заметок пока нет.');assert.equal(writes,1);cleanup();
});

test('editor rejects invalid file and cancellation without replacing existing text',async()=>{
 globalThis.confirm=()=>false;globalThis.fetch=async()=>reply({text:'Исходный текст',updated:null});render(React.createElement(NoteEditor,{lesson:'a',onDirtyChange:()=>{}}));const textarea=await screen.findByLabelText('Текст заметки');const input=screen.getByLabelText('Загрузить TXT');
 fireEvent.change(input,{target:{files:[{size:1,arrayBuffer:async()=>new Uint8Array([255])}]}});await screen.findByText(/UTF-8/);assert.equal(textarea.value,'Исходный текст');
 fireEvent.change(input,{target:{files:[{size:3,arrayBuffer:async()=>new TextEncoder().encode('abc')}]}});await waitFor(()=>assert.equal(screen.queryByText(/UTF-8/),null));assert.equal(textarea.value,'Исходный текст');cleanup();
});

test('export uses the current uncommitted editor text',async()=>{
 let blob,filename;const create=URL.createObjectURL,revoke=URL.revokeObjectURL,click=window.HTMLAnchorElement.prototype.click;
 URL.createObjectURL=value=>{blob=value;return 'blob:test'};URL.revokeObjectURL=()=>{};window.HTMLAnchorElement.prototype.click=function(){filename=this.download};
 try{globalThis.fetch=async()=>reply({text:'Старый текст',updated:null});render(React.createElement(NoteEditor,{lesson:'a',onDirtyChange:()=>{}}));const textarea=await screen.findByLabelText('Текст заметки');fireEvent.change(textarea,{target:{value:'Несохранённый текст 🌍'}});fireEvent.click(screen.getByText('Выгрузить TXT'));assert.equal(await blob.text(),'Несохранённый текст 🌍');assert.equal(filename,'academy-note-a.txt')}finally{URL.createObjectURL=create;URL.revokeObjectURL=revoke;window.HTMLAnchorElement.prototype.click=click;cleanup()}
});
