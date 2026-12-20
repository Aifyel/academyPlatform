import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const PostgresLab=(await vite.ssrLoadModule('/src/PostgresLab.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
const Editor=({value,onChange,editable})=>React.createElement('textarea',{'aria-label':'PostgreSQL код',value,disabled:!editable,onChange:e=>onChange(e.target.value)});
const token='pg-11111111-1111-4111-8111-111111111111';
const reply=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const renderPG=()=>render(React.createElement(PostgresLab,{theme:'light',onDirtyChange:()=>{},Editor}));
function prepare(){cleanup();window.sessionStorage.clear();globalThis.confirm=()=>true}

test('starts session, executes SQL, displays real server result and closes explicitly',async()=>{
 prepare();const requests=[];globalThis.fetch=async(url,options)=>{const body=JSON.parse(options.body);requests.push({url,body});if(url.endsWith('/start'))return reply({ok:true,session:token});if(url.endsWith('/run'))return reply({ok:true,sets:[{command:'SELECT',columns:['n'],rows:[[42]],affectedRows:0}],truncated:false,cellsTruncated:false,columnsTruncated:false});return reply({ok:true})};
 renderPG();fireEvent.click(screen.getByText('Запустить лабораторию'));await screen.findByText('Сессия активна');assert.equal(window.sessionStorage.getItem('academy.postgres.session.v1'),token);fireEvent.change(screen.getByLabelText('PostgreSQL код'),{target:{value:'select 42'}});fireEvent.click(screen.getByText('Выполнить SQL'));await screen.findByText('42');assert.equal(requests[1].body.query,'select 42');fireEvent.change(screen.getByLabelText('PostgreSQL код'),{target:{value:'select 10'}});assert.ok(screen.getByText('Результаты предыдущего запроса.'));fireEvent.click(screen.getByText('Завершить сессию'));await screen.findByText('Сессия завершена. Временная база удалена.');assert.equal(window.sessionStorage.getItem('academy.postgres.session.v1'),null);cleanup();
});

test('saved session and SQL draft are restored, while a dead session is cleared',async()=>{
 prepare();window.sessionStorage.setItem('academy.postgres.session.v1',token);window.sessionStorage.setItem('academy.postgres.query.v1',JSON.stringify({version:1,query:'select 7'}));globalThis.fetch=async()=>reply({ok:true,busy:false});let view=renderPG();await screen.findByText('Сессия активна');assert.equal(screen.getByLabelText('PostgreSQL код').value,'select 7');view.unmount();globalThis.fetch=async()=>reply({ok:false,error:'Сессия завершена',sessionEnded:true},410);renderPG();await screen.findByText('Сессия завершена');assert.equal(window.sessionStorage.getItem('academy.postgres.session.v1'),null);cleanup();
});

test('cancellation requires status check before running again',async()=>{
 prepare();window.sessionStorage.setItem('academy.postgres.session.v1',token);let ran=0;globalThis.fetch=async(url,opts)=>{if(url.endsWith('/status'))return reply({ok:true,busy:false});if(url.endsWith('/run')){ran++;return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError'))))}return reply({})};
 renderPG();await screen.findByText('Сессия активна');fireEvent.click(screen.getByText('Выполнить SQL'));fireEvent.click(screen.getByText('Отменить и проверить сессию'));await screen.findByText(/Выполнение отменено/);assert.equal(screen.getByText('Выполнить SQL').disabled,true);fireEvent.click(screen.getByText('Проверить сессию'));await waitFor(()=>assert.equal(screen.getByText('Выполнить SQL').disabled,false));assert.equal(ran,1);cleanup();
});

test('confirmed SQL error keeps session usable; uncertain error asks for status',async()=>{
 prepare();window.sessionStorage.setItem('academy.postgres.session.v1',token);let fail='sql';globalThis.fetch=async(url)=>{if(url.endsWith('/status'))return reply({ok:true,busy:false});if(fail==='sql')return reply({ok:false,error:'Ошибка SQL'},400);throw Error('offline')};
 renderPG();await screen.findByText('Сессия активна');fireEvent.click(screen.getByText('Выполнить SQL'));await screen.findByText('Ошибка SQL');assert.equal(screen.getByText('Выполнить SQL').disabled,false);fail='network';fireEvent.click(screen.getByText('Выполнить SQL'));await screen.findByText(/команда могла изменить данные/);assert.equal(screen.getByText('Выполнить SQL').disabled,true);cleanup();
});

test('damaged saved draft and session are never overwritten automatically',async()=>{
 prepare();window.sessionStorage.setItem('academy.postgres.query.v1','damaged');window.sessionStorage.setItem('academy.postgres.session.v1','bad');renderPG();assert.ok(screen.getByText(/черновик несовместим/));assert.ok(screen.getByText(/идентификатор сохранённой сессии повреждён/i));assert.equal(window.sessionStorage.getItem('academy.postgres.query.v1'),'damaged');globalThis.confirm=()=>false;fireEvent.click(screen.getByText('Удалить черновик'));assert.equal(window.sessionStorage.getItem('academy.postgres.query.v1'),'damaged');cleanup();
});
