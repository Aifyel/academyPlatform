import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup,act,within}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const ExerciseEditor=(await vite.ssrLoadModule('/src/ExerciseEditor.jsx')).default;
const {readGoFile,goBytes}=await vite.ssrLoadModule('/src/goFiles.js');
after(async()=>{cleanup();await vite.close();dom.window.close()});
const Editor=({value,onChange,editable})=>React.createElement('textarea',{'aria-label':'Go код',value,disabled:!editable,onChange:e=>onChange(e.target.value)});
const ex={id:'sum-positive',title:'Задание',description:'Описание',difficulty:'easy',starter:'starter',hint:'Подсказка',tests:'test'};
const props={exercise:ex,active:false,theme:'light',runner:{available:false,message:'Нет Docker'},onCheckRunner:()=>{},onPrepareRunner:()=>{},onDirtyChange:()=>{},refresh:async()=>{},Editor};
const reply=(data,ok=true)=>({ok,json:async()=>data});
const attempt={id:5,exercise:'sum-positive',mode:'full',status:'Accepted',created:'2026-01-01T00:00:00.000Z',code:'old code',output:'old result'};
function prepare(){cleanup();globalThis.confirm=()=>true;globalThis.fetch=async(url,opts)=>url.includes('/drafts/')?reply({code:'saved code',version:2}):url.endsWith('/attempts')?reply([attempt]):reply(attempt)}

test('history inspection preserves draft; restore requires confirmation and stays unsaved',async()=>{
 prepare();render(React.createElement(ExerciseEditor,props));const editor=await screen.findByLabelText('Go код');fireEvent.change(editor,{target:{value:'unsaved'}});fireEvent.click(screen.getByText('Загрузить историю попыток'));fireEvent.click(await screen.findByText('Посмотреть'));await screen.findByText('old code');assert.equal(editor.value,'unsaved');assert.ok(screen.getByText('Вывод проверки'));
 globalThis.confirm=()=>false;fireEvent.click(screen.getByText('Восстановить код'));assert.equal(editor.value,'unsaved');globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Восстановить код'));assert.equal(editor.value,'old code');assert.ok(screen.getByText('Есть несохранённые изменения'));cleanup();
});

test('history pagination uses last id and presents older records',async()=>{
 prepare();let paths=[];globalThis.fetch=async(url,opts)=>{paths.push(url);if(url.includes('/drafts/'))return reply({code:'saved',version:1});if(url.includes('?before='))return reply([{...attempt,id:1}]);return reply(Array.from({length:50},(_,i)=>({...attempt,id:100-i}))) };
 render(React.createElement(ExerciseEditor,props));await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Загрузить историю попыток'));fireEvent.click(await screen.findByText('Показать более ранние'));await waitFor(()=>assert.ok(paths.some(x=>x.endsWith('?before=51'))));await waitFor(()=>assert.equal(screen.queryByText('Показать более ранние'),null));assert.equal(screen.getAllByText('Посмотреть').length,51);cleanup();
});

test('deleting a history attempt requires warning, refreshes progress and keeps editor text',async()=>{
 prepare();let deleted=false,refreshes=0;globalThis.fetch=async(url,opts)=>{if(opts.method==='DELETE'){deleted=true;return reply({ok:true})}if(url.includes('/drafts/'))return reply({code:'saved code',version:1});if(url.endsWith('/attempts'))return reply([attempt]);return reply(attempt)};
 render(React.createElement(ExerciseEditor,{...props,refresh:async()=>refreshes++}));const editor=await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Загрузить историю попыток'));fireEvent.click(await screen.findByText('Посмотреть'));await screen.findByText('old code');
 globalThis.confirm=()=>false;fireEvent.click(screen.getByText('Удалить попытку'));assert.equal(deleted,false);globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Удалить попытку'));await screen.findByText(/Попытка удалена/);assert.equal(deleted,true);assert.equal(refreshes,1);assert.equal(editor.value,'saved code');cleanup();
});

test('uncertain deletion keeps visible attempt for recovery',async()=>{
 prepare();globalThis.fetch=async(url,opts)=>{if(opts.method==='DELETE')throw Error('offline');if(url.includes('/drafts/'))return reply({code:'saved',version:1});if(url.endsWith('/attempts'))return reply([attempt]);return reply(attempt)};
 render(React.createElement(ExerciseEditor,props));await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Загрузить историю попыток'));fireEvent.click(await screen.findByText('Посмотреть'));await screen.findByText('old code');fireEvent.click(screen.getByText('Удалить попытку'));await screen.findByText(/Удаление не подтверждено/);assert.ok(screen.getByText('old code'));cleanup();
});

test('Go files use UTF-8 byte limits and imports leave database unchanged',async()=>{
 prepare();let puts=0;globalThis.fetch=async(_url,opts)=>{if(opts.method==='PUT')puts++;return reply({code:'saved',version:2})};render(React.createElement(ExerciseEditor,props));const editor=await screen.findByLabelText('Go код'),input=screen.getByLabelText('Загрузить Go-файл');
 const data=new TextEncoder().encode('package main\n// Привет');fireEvent.change(input,{target:{files:[{size:data.length,arrayBuffer:async()=>data}]}});await waitFor(()=>assert.equal(editor.value,'package main\n// Привет'));assert.equal(puts,0);assert.equal(goBytes('я'),2);await assert.rejects(readGoFile({size:100001}),/100 000/);await assert.rejects(readGoFile({size:1,arrayBuffer:async()=>new Uint8Array([255])}),/UTF-8/);
 fireEvent.change(editor,{target:{value:'я'.repeat(50001)}});assert.equal(screen.getByText('Сохранить черновик').disabled,true);assert.ok(screen.getByText(/Код превышает/));cleanup();
});

test('late history load cannot update an unmounted component',async()=>{
 prepare();let resolve;globalThis.fetch=async(url)=>url.includes('/drafts/')?reply({code:'saved',version:1}):new Promise(r=>resolve=r);
 const view=render(React.createElement(ExerciseEditor,props));await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Загрузить историю попыток'));view.unmount();await act(async()=>resolve(reply([attempt])));cleanup();
});

test('mocked runner result is labeled as belonging to the previous code after edits',async()=>{
 prepare();let ran=0;globalThis.fetch=async(url,opts)=>{if(url.includes('/drafts/'))return reply({code:'saved code',version:2});if(url.endsWith('/run')){ran++;assert.equal(JSON.parse(opts.body).code,'saved code');return reply({status:'Accepted',message:'passed',tests:[],output:'ok'})}if(url.endsWith('/attempts'))return reply([attempt]);return reply(attempt)};
 render(React.createElement(ExerciseEditor,{...props,runner:{available:true}}));const editor=await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Полная проверка'));await screen.findByText('passed');assert.equal(ran,1);fireEvent.change(editor,{target:{value:'new code'}});assert.ok(screen.getByText(/результат предыдущей версии кода/));cleanup();
});

test('saving a restored attempt uses the current draft version and preserves local code on conflict',async()=>{
 prepare();let saved;globalThis.fetch=async(url,opts)=>{if(url.includes('/drafts/')&&opts.method==='GET')return reply({code:'saved',version:9});if(url.includes('/drafts/')&&opts.method==='PUT'){saved=JSON.parse(opts.body);return reply({error:'Конфликт'},false)}if(url.endsWith('/attempts'))return reply([attempt]);return reply(attempt)};
 render(React.createElement(ExerciseEditor,props));const editor=await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Загрузить историю попыток'));fireEvent.click(await screen.findByText('Посмотреть'));await screen.findByText('old code');fireEvent.click(screen.getByText('Восстановить код'));fireEvent.click(screen.getByText('Сохранить черновик'));await screen.findByText('Конфликт');assert.deepEqual(saved,{code:'old code',version:9});assert.equal(editor.value,'old code');cleanup();
});

test('a runner result that was not recorded displays the history warning',async()=>{
 prepare();globalThis.fetch=async(url,opts)=>{if(url.includes('/drafts/'))return reply({code:'saved',version:1});if(url.endsWith('/run'))return reply({status:'Accepted',message:'passed',historySaved:false,historyWarning:'Результат не сохранён'});if(url.endsWith('/attempts'))return reply([]);return reply(attempt)};
 render(React.createElement(ExerciseEditor,{...props,runner:{available:true}}));await screen.findByLabelText('Go код');fireEvent.click(screen.getByText('Полная проверка'));await screen.findByText('Результат не сохранён');cleanup();
});
