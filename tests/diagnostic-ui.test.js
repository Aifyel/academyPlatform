import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const Diagnostic=(await vite.ssrLoadModule('/src/Diagnostic.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
const catalog={modules:[{id:'one',title:'Первый',lessons:['a']},{id:'two',title:'Второй',lessons:['b']}],lessons:[{id:'a',title:'А',question:{prompt:'Первый вопрос?',options:['Да','Нет']}},{id:'b',title:'Б',question:{prompt:'Второй вопрос?',options:['Возможно','Никогда']}}]};
const props={catalog,onOpen:()=>{},onDirtyChange:()=>{}};
const reply=(data,ok=true)=>({ok,json:async()=>data});
function prepare(){cleanup();window.sessionStorage.clear();globalThis.confirm=()=>true;globalThis.fetch=async()=>reply([])}

test('drafts survive navigation between modules and remount',async()=>{
 prepare();let view=render(React.createElement(Diagnostic,props));await screen.findByText('Первый вопрос?');
 fireEvent.click(screen.getByLabelText('Да'));fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'two'}});fireEvent.click(screen.getByLabelText('Никогда'));
 fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'one'}});assert.equal(screen.getByLabelText('Да').checked,true);
 view.unmount();render(React.createElement(Diagnostic,props));assert.equal(screen.getByLabelText('Да').checked,true);
 fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'two'}});assert.equal(screen.getByLabelText('Никогда').checked,true);cleanup();
});

test('changed questions protect incompatible drafts from overwrite',async()=>{
 prepare();window.sessionStorage.setItem('academy.diagnostic.v1.one',JSON.stringify({version:1,questions:[],answers:{a:0}}));const before=window.sessionStorage.getItem('academy.diagnostic.v1.one');
 render(React.createElement(Diagnostic,props));assert.ok(screen.getByText(/несовместим/));assert.equal(window.sessionStorage.getItem('academy.diagnostic.v1.one'),before);
 fireEvent.click(screen.getByText('Удалить черновик'));assert.ok(screen.getByText('Первый вопрос?'));assert.equal(window.sessionStorage.getItem('academy.diagnostic.v1.one'),null);cleanup();
});

test('blocked browser storage warns and requires confirmation to switch',async()=>{
 prepare();const original=window.Storage.prototype.setItem;window.Storage.prototype.setItem=function(){throw new Error('blocked')};
 try{render(React.createElement(Diagnostic,props));fireEvent.click(screen.getByLabelText('Да'));assert.ok(screen.getByText(/Хранилище вкладки недоступно/));globalThis.confirm=()=>false;fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'two'}});assert.ok(screen.getByText('Первый вопрос?'));assert.equal(screen.getByLabelText('Да').checked,true)}finally{window.Storage.prototype.setItem=original;cleanup()}
});

test('uncertain submit survives remount and retry uses exactly the same request',async()=>{
 prepare();let requests=[],gets=0,success=false;globalThis.fetch=async(_url,options)=>{if(!options){gets++;return reply([])}requests.push(JSON.parse(options.body));if(!success)throw new Error('offline');return reply({moduleTitle:'Первый',created:new Date().toISOString(),correct:1,total:1,results:[{lesson:'a',title:'А',correct:true,explanation:'Хорошо'}]})};
 const view=render(React.createElement(Diagnostic,props));fireEvent.click(screen.getByLabelText('Да'));fireEvent.click(screen.getByText('Проверить ответы'));await screen.findByText(/Не удалось подтвердить результат/);
 assert.ok(window.sessionStorage.getItem('academy.diagnostic.v1.one'));await waitFor(()=>assert.ok(gets>=2));view.unmount();render(React.createElement(Diagnostic,props));assert.equal(screen.getByLabelText('Да').matches(':disabled'),true);success=true;fireEvent.click(screen.getByText('Повторить отправку'));await screen.findByText(/Правильных ответов/);assert.deepEqual(requests[0],requests[1]);assert.equal(window.sessionStorage.getItem('academy.diagnostic.v1.one'),null);cleanup();
});

test('abandoning an uncertain submission requires confirmation and unlocks answers',async()=>{
 prepare();globalThis.fetch=async(_url,options)=>{if(options)throw new Error('offline');return reply([])};
 render(React.createElement(Diagnostic,props));fireEvent.click(screen.getByLabelText('Да'));fireEvent.click(screen.getByText('Проверить ответы'));await screen.findByText(/Не удалось подтвердить результат/);
 globalThis.confirm=()=>false;fireEvent.click(screen.getByText('Отказаться от повтора'));assert.equal(screen.getByLabelText('Да').matches(':disabled'),true);
 globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Отказаться от повтора'));assert.equal(screen.getByLabelText('Да').matches(':disabled'),false);assert.equal(JSON.parse(window.sessionStorage.getItem('academy.diagnostic.v1.one')).pending,undefined);cleanup();
});
test('successful check clears only its own draft',async()=>{
 prepare();globalThis.fetch=async(_url,options)=>options?reply({moduleTitle:'Первый',created:new Date().toISOString(),correct:1,total:1,results:[{lesson:'a',title:'А',correct:true,explanation:'Хорошо'}]}):reply([]);
 render(React.createElement(Diagnostic,props));fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'two'}});fireEvent.click(screen.getByLabelText('Возможно'));fireEvent.change(screen.getByLabelText('Модуль'),{target:{value:'one'}});fireEvent.click(screen.getByLabelText('Да'));fireEvent.click(screen.getByText('Проверить ответы'));
 await screen.findByText(/Правильных ответов/);assert.equal(window.sessionStorage.getItem('academy.diagnostic.v1.one'),null);assert.ok(window.sessionStorage.getItem('academy.diagnostic.v1.two'));cleanup();
});

test('unreadable storage is never overwritten by editing',async()=>{
 prepare();const get=window.Storage.prototype.getItem,set=window.Storage.prototype.setItem;let writes=0;window.Storage.prototype.getItem=function(){throw new Error('blocked')};window.Storage.prototype.setItem=function(){writes++};
 try{render(React.createElement(Diagnostic,props));fireEvent.click(screen.getByLabelText('Да'));assert.ok(screen.getByText(/Хранилище вкладки недоступно/));assert.equal(writes,0)}finally{window.Storage.prototype.getItem=get;window.Storage.prototype.setItem=set;cleanup()}
});

test('corrupt pending metadata cannot overwrite a recoverable draft',()=>{
 prepare();const raw=JSON.stringify({version:1,questions:[{id:'a',prompt:'Первый вопрос?',options:['Да','Нет']}],answers:{a:0},pending:{id:'wrong',answers:[0]}});window.sessionStorage.setItem('academy.diagnostic.v1.one',raw);
 render(React.createElement(Diagnostic,props));assert.ok(screen.getByText(/несовместим/));assert.equal(window.sessionStorage.getItem('academy.diagnostic.v1.one'),raw);cleanup();
});
