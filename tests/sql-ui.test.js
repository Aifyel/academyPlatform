import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const SQLPlayground=(await vite.ssrLoadModule('/src/SQLPlayground.jsx')).default;
const {readSqlFile}=await vite.ssrLoadModule('/src/sqlDraft.js');
after(async()=>{cleanup();await vite.close();dom.window.close()});
const Editor=({value,onChange,editable})=>React.createElement('textarea',{'aria-label':'SQL',value,disabled:!editable,onChange:e=>onChange(e.target.value)});
const renderSQL=()=>render(React.createElement(SQLPlayground,{theme:'light',onDirtyChange:()=>{},Editor}));
const reply=data=>({ok:true,json:async()=>data});
function prepare(){cleanup();window.sessionStorage.clear();globalThis.confirm=()=>true}

test('SQL draft survives unmount and reset requires confirmation',async()=>{
 prepare();let view=renderSQL();fireEvent.change(screen.getByLabelText('SQL'),{target:{value:'SELECT 123'}});view.unmount();renderSQL();assert.equal(screen.getByLabelText('SQL').value,'SELECT 123');globalThis.confirm=()=>false;fireEvent.click(screen.getByText('Восстановить пример'));assert.equal(screen.getByLabelText('SQL').value,'SELECT 123');globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Восстановить пример'));assert.match(screen.getByLabelText('SQL').value,/FROM users/);cleanup();
});

test('results are tied to the executed query and truncation is visible',async()=>{
 prepare();globalThis.fetch=async()=>reply({ok:true,columns:['n'],rows:[[42]],truncated:true,truncationReason:'size',cellsTruncated:true});renderSQL();fireEvent.click(screen.getByText('Выполнить'));await screen.findByText('42');assert.ok(screen.getByText(/достигнут лимит размера/));assert.ok(screen.getByText(/длинные ячейки сокращены/));fireEvent.change(screen.getByLabelText('SQL'),{target:{value:'SELECT 3'}});assert.ok(screen.getByText(/Результат предыдущего запроса/));cleanup();
});

test('cancel aborts the request and keeps previous editor text',async()=>{
 prepare();let aborted=false;globalThis.fetch=(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('cancelled','AbortError'))}));renderSQL();fireEvent.change(screen.getByLabelText('SQL'),{target:{value:'SELECT 7'}});fireEvent.click(screen.getByText('Выполнить'));assert.equal(screen.getByLabelText('SQL').disabled,true);fireEvent.click(screen.getByText('Отменить'));await screen.findByText('Выполнение отменено.');assert.equal(aborted,true);assert.equal(screen.getByLabelText('SQL').value,'SELECT 7');cleanup();
});

test('damaged draft is protected from overwrite',async()=>{
 prepare();window.sessionStorage.setItem('academy.sql.draft.v1','bad-json');renderSQL();assert.ok(screen.getByText(/Черновик повреждён/));assert.equal(window.sessionStorage.getItem('academy.sql.draft.v1'),'bad-json');globalThis.confirm=()=>false;fireEvent.click(screen.getByText('Удалить черновик'));assert.equal(window.sessionStorage.getItem('academy.sql.draft.v1'),'bad-json');globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Удалить черновик'));assert.equal(window.sessionStorage.getItem('academy.sql.draft.v1'),null);assert.ok(screen.getByLabelText('SQL'));cleanup();
});

test('unreadable storage cannot be overwritten and oversized queries cannot run',async()=>{
 prepare();const original=window.Storage.prototype.getItem,set=window.Storage.prototype.setItem;let writes=0;window.Storage.prototype.getItem=()=>{throw Error('blocked')};window.Storage.prototype.setItem=()=>{writes++};
 try{renderSQL();fireEvent.change(screen.getByLabelText('SQL'),{target:{value:'x'.repeat(10001)}});assert.equal(writes,0);assert.equal(screen.getByText('Выполнить').disabled,true);assert.ok(screen.getByText(/Черновик не сохранён/))}finally{window.Storage.prototype.getItem=original;window.Storage.prototype.setItem=set;cleanup()}
});

test('SQL file is validated and imported only after confirmation',async()=>{
 prepare();renderSQL();const textarea=screen.getByLabelText('SQL'),input=screen.getByLabelText('Загрузить SQL');const bytes=new TextEncoder().encode('SELECT 42');
 globalThis.confirm=()=>false;fireEvent.change(input,{target:{files:[{size:bytes.length,arrayBuffer:async()=>bytes}]}});await waitFor(()=>assert.equal(input.disabled,false));assert.notEqual(textarea.value,'SELECT 42');
 globalThis.confirm=()=>true;fireEvent.change(input,{target:{files:[{size:bytes.length,arrayBuffer:async()=>bytes}]}});await waitFor(()=>assert.equal(textarea.value,'SELECT 42'));
 await assert.rejects(readSqlFile({size:40001}),/слишком большой/);await assert.rejects(readSqlFile({size:1,arrayBuffer:async()=>new Uint8Array([255])}),/UTF-8/);cleanup();
});
