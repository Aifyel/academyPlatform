import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,sessionStorage:dom.window.sessionStorage,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;const {render,screen,fireEvent,cleanup,waitFor}=await import('@testing-library/react');const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});const Component=(await vite.ssrLoadModule('/src/DockerSql.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
const Editor=({value,onChange,editable,...props})=>React.createElement('textarea',{'aria-label':props['aria-label'],value,disabled:!editable,onChange:e=>onChange(e.target.value)});
const token='pgdocker-11111111-1111-4111-8111-111111111111';const reply=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
function prepare(){cleanup();sessionStorage.clear();globalThis.confirm=()=>true}function show(){return render(React.createElement(Component,{token,Editor}))}

test('two editors persist independently and submit separate requests',async()=>{prepare();const requests=[];globalThis.fetch=async(url,options)=>{requests.push(JSON.parse(options.body));return reply({ok:true,sets:[{command:'SELECT',columns:['n'],rows:[[42]],affectedRows:1}]})};show();fireEvent.change(screen.getByLabelText('SQL A'),{target:{value:'begin'}});fireEvent.change(screen.getByLabelText('SQL B'),{target:{value:'select 42'}});fireEvent.click(screen.getByText('Выполнить A'));await screen.findByText('Результат A');fireEvent.click(screen.getByText('Выполнить B'));await screen.findByText('Результат B');assert.deepEqual(requests.map(x=>[x.slot,x.query]),[['A','begin'],['B','select 42']]);cleanup();show();assert.equal(screen.getByLabelText('SQL A').value,'begin');assert.equal(screen.getByLabelText('SQL B').value,'select 42');cleanup()});

test('cancel requires a successful reset before reusing connection',async()=>{prepare();globalThis.fetch=(url,opts)=>{if(url.endsWith('/reset'))return Promise.resolve(reply({ok:true}));return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('abort','AbortError'))))};show();fireEvent.click(screen.getByText('Выполнить A'));fireEvent.click(screen.getByText('Отменить A'));await screen.findByText(/Отмена отправлена/);assert.equal(screen.getByText('Выполнить A').disabled,true);assert.equal(screen.getByText('Выполнить B').disabled,false);fireEvent.click(screen.getByText('Сбросить A'));await waitFor(()=>assert.equal(screen.getByText('Выполнить A').disabled,false));cleanup()});

test('malformed drafts are preserved instead of silently overwritten',()=>{prepare();sessionStorage.setItem('academy.postgres.docker.queries.v1','{invalid');show();assert.ok(screen.getByText(/Черновики Docker SQL повреждены/));assert.equal(sessionStorage.getItem('academy.postgres.docker.queries.v1'),'{invalid');cleanup()});
