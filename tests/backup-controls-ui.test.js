import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,cleanup}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const BackupControls=(await vite.ssrLoadModule('/src/BackupControls.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
test('backup section explains excluded data, requires confirmation and links to PostgreSQL',()=>{
 let downloads=0,opens=0,confirmText='',allow=false;globalThis.confirm=message=>(confirmText=message,allow);
 render(React.createElement(BackupControls,{onDownload:()=>downloads++,onRestore:()=>{},onOpenPostgres:()=>opens++}));
 assert.ok(screen.getByText(/не входят в JSON-копию/));assert.ok(screen.getByText(/Копирование только папки данных академии также не копирует Docker-том/));
 fireEvent.click(screen.getByRole('button',{name:'Скачать копию'}));assert.equal(downloads,0);assert.match(confirmText,/не защищена паролем/);assert.match(confirmText,/Постоянная база PostgreSQL/);
 allow=true;fireEvent.click(screen.getByRole('button',{name:'Скачать копию'}));assert.equal(downloads,1);fireEvent.click(screen.getByRole('button',{name:'Открыть постоянный PostgreSQL'}));assert.equal(opens,1);cleanup();
});
test('restore input forwards the file event without implicitly exporting or navigating',()=>{
 let event,downloads=0,opens=0;render(React.createElement(BackupControls,{onDownload:()=>downloads++,onRestore:e=>event=e,onOpenPostgres:()=>opens++}));const input=screen.getByLabelText('Восстановить из файла');const file=new dom.window.File(['{}'],'backup.json',{type:'application/json'});fireEvent.change(input,{target:{files:[file]}});assert.equal(event.target.files[0].name,'backup.json');assert.equal(downloads,0);assert.equal(opens,0);cleanup();
});
