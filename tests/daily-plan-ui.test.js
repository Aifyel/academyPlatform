import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const DailyPlan=(await vite.ssrLoadModule('/src/DailyPlan.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
const catalog={modules:[{lessons:['functions']}],lessons:[{id:'functions',number:1,title:'Функции',minutes:15}]};
const state={settings:[],progress:[],reviews:[],solved:[],drafts:[]};
const item=(done=false)=>({id:'lesson-functions',kind:'lesson',lesson:'functions',minutes:15,done});
const reply=(data,ok=true)=>({ok,json:async()=>data});

test('plan conflict retains local edits, compares and explicitly rebases with CAS',async()=>{
 let row={version:1,minutes:30,items:[item()]},writes=[];
 globalThis.confirm=()=>true;
 globalThis.fetch=async(_url,opts)=>{if(opts.method==='GET')return reply({...row});const body=JSON.parse(opts.body);writes.push(body);if(body.version!==row.version)return reply({error:'План изменён в другом окне'},false);row={version:row.version+1,minutes:body.minutes,items:body.items};return reply({version:row.version})};
 render(React.createElement(DailyPlan,{catalog,state,onOpen:()=>{},onDirtyChange:()=>{}}));
 await screen.findByLabelText('Отметить пункт плана выполненным');
 fireEvent.click(screen.getByLabelText('Отметить пункт плана выполненным'));
 row={version:2,minutes:40,items:[item()]};
 fireEvent.click(screen.getByText('Сохранить'));
 await screen.findByText(/Сохранение не подтверждено/);
 assert.equal(screen.getByLabelText('Отметить пункт плана выполненным').checked,true);
 fireEvent.click(screen.getByText('Сравнить с сохранённым'));
 await screen.findByText('Сохранённая версия 2');
 fireEvent.click(screen.getByText('Оставить мои изменения'));
 fireEvent.click(screen.getByText('Сохранить'));
 await waitFor(()=>assert.equal(row.version,3));
 assert.equal(writes[1].version,2);assert.equal(row.items[0].done,true);assert.equal(row.minutes,30);
 cleanup();
});

test('failed initial plan load can be retried without editing an unloaded plan',async()=>{
 let requests=0;globalThis.fetch=async()=>{requests++;if(requests===1)throw new Error('offline');return reply({version:0,minutes:null,items:null})};
 render(React.createElement(DailyPlan,{catalog,state,onOpen:()=>{},onDirtyChange:()=>{}}));
 fireEvent.click(await screen.findByText('Повторить загрузку'));
 await screen.findByLabelText('Отметить пункт плана выполненным');assert.equal(requests,2);cleanup();
});

test('import validates date and content before replacing local edits',async()=>{
 globalThis.confirm=()=>true;globalThis.fetch=async()=>reply({version:0,minutes:null,items:null});
 render(React.createElement(DailyPlan,{catalog,state,onOpen:()=>{},onDirtyChange:()=>{}}));
 const checkbox=await screen.findByLabelText('Отметить пункт плана выполненным');fireEvent.click(checkbox);
 const date=screen.getByText(/План на /).textContent.match(/\d{4}-\d{2}-\d{2}/)[0];
 const input=screen.getByLabelText('Загрузить план из файла');
 const file=value=>({size:100,text:async()=>JSON.stringify(value)});
 fireEvent.change(input,{target:{files:[file({date:'2000-01-01',minutes:30,items:[item()]})]}});
 await screen.findByText(/Дата файла не совпадает/);assert.equal(checkbox.checked,true);
 fireEvent.change(input,{target:{files:[file({date,minutes:30,items:[item()]})]}});
 await waitFor(()=>assert.equal(screen.getByLabelText('Отметить пункт плана выполненным').checked,false));
 assert.ok(screen.getByText(/Есть несохранённые изменения/));cleanup();
});

test('saving serializes requests and preserves edits made during the request',async()=>{
 let resolveSave,writes=0,flags=[];
 globalThis.fetch=async(_url,opts)=>{if(opts.method==='GET')return reply({version:1,minutes:30,items:[item()]});writes++;return new Promise(resolve=>resolveSave=resolve)};
 render(React.createElement(DailyPlan,{catalog,state,onOpen:()=>{},onDirtyChange:v=>flags.push(v)}));
 const checkbox=await screen.findByLabelText('Отметить пункт плана выполненным');fireEvent.click(checkbox);fireEvent.click(screen.getByText('Сохранить'));
 assert.equal(writes,1);assert.equal(flags.at(-1),true);fireEvent.click(checkbox);resolveSave(reply({version:2}));
 await screen.findByText(/Есть несохранённые изменения/);assert.equal(checkbox.checked,false);assert.equal(writes,1);cleanup();
});

test('uncertain save can be reconciled with the actually committed version',async()=>{
 let row={version:1,minutes:30,items:[item()]};
 globalThis.confirm=()=>true;globalThis.fetch=async(_url,opts)=>{if(opts.method==='GET')return reply({...row});const body=JSON.parse(opts.body);row={version:2,minutes:body.minutes,items:body.items};throw new Error('connection lost')};
 render(React.createElement(DailyPlan,{catalog,state,onOpen:()=>{},onDirtyChange:()=>{}}));
 fireEvent.click(await screen.findByLabelText('Отметить пункт плана выполненным'));fireEvent.click(screen.getByText('Сохранить'));
 await screen.findByText(/Сохранение не подтверждено/);fireEvent.click(screen.getByText('Сравнить с сохранённым'));await screen.findByText('Сохранённая версия 2');
 fireEvent.click(screen.getByText('Загрузить сохранённую'));assert.equal(screen.getByLabelText('Отметить пункт плана выполненным').checked,true);assert.ok(screen.getByText(/Загружена сохранённая версия/));cleanup();
});
test('long lesson displays partial time and SQL or design practice can be added and saved',async()=>{
 const c={modules:[{lessons:['long','pg','sd']}],lessons:[{id:'long',number:'1',title:'Длинная глава',minutes:55},{id:'pg',module:'postgresql',number:'2',title:'SQL',minutes:40},{id:'sd',module:'system-design',number:'3',title:'Дизайн',minutes:40}]};let saved;globalThis.fetch=async(_url,opts)=>opts.method==='GET'?reply({version:0,minutes:null,items:null}):(saved=JSON.parse(opts.body),reply({version:1}));
 render(React.createElement(DailyPlan,{catalog:c,state,onOpen:()=>{},onDirtyChange:()=>{}}));await screen.findByText('Изучить часть: Длинная глава');assert.ok(screen.getByText(/не отслеживают место остановки/));fireEvent.click(screen.getByLabelText('Удалить пункт'));fireEvent.change(screen.getByLabelText('Тип'),{target:{value:'practice'}});fireEvent.change(screen.getByLabelText('Урок'),{target:{value:'pg'}});fireEvent.click(screen.getByText('Добавить'));fireEvent.change(screen.getByLabelText('Урок'),{target:{value:'sd'}});fireEvent.click(screen.getByText('Добавить'));assert.ok(screen.getByText('Практика: SQL'));assert.ok(screen.getByText('Практика: Дизайн'));fireEvent.click(screen.getByText('Сохранить'));await waitFor(()=>assert.equal(saved.items.length,2));assert.deepEqual(saved.items.map(i=>i.lesson),['pg','sd']);cleanup();
});
