import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,sessionStorage:dom.window.sessionStorage,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;const {render,screen,fireEvent,cleanup}=await import('@testing-library/react');const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});const Component=(await vite.ssrLoadModule('/src/DockerPostgres.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
const token='pgdocker-11111111-1111-4111-8111-111111111111';const reply=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});const details={host:'127.0.0.1',port:25432,user:'academy',database:'academy',password:'temporary'};
const Editor=({value,onChange,editable})=>React.createElement('textarea',{value,disabled:!editable,onChange:e=>onChange(e.target.value)});
function setup(){cleanup();window.sessionStorage.clear();globalThis.confirm=()=>true}function show(){return render(React.createElement(Component,{onDirtyChange:()=>{},Editor}))}

test('download, start, reconnect and delete through UI',async()=>{setup();const calls=[];let image=false;globalThis.fetch=async(url,options)=>{const action=url.split('/').at(-1),body=JSON.parse(options.body);calls.push({action,body});if(action==='status')return reply(image?{available:true}:{available:false,canDownload:true,message:'Нет образа'});if(action==='prepare'){image=true;return reply({ok:true})}if(action==='start')return reply({ok:true,session:token,...details});if(action==='session')return reply({ok:true,...details});return reply({ok:true})};const view=show();await screen.findByText('Загрузить образ');fireEvent.click(screen.getByText('Загрузить образ'));await screen.findByText('Образ postgres:17 доступен');fireEvent.click(screen.getByText('Создать временную базу'));await screen.findByText('25432');assert.equal(window.sessionStorage.getItem('academy.postgres.docker.session.v1'),token);view.unmount();show();await screen.findByText('25432');assert.ok(calls.some(x=>x.action==='session'&&x.body.session===token));fireEvent.click(screen.getByText('Удалить базу и контейнер'));await screen.findByText('Создать временную базу');assert.equal(window.sessionStorage.getItem('academy.postgres.docker.session.v1'),null);cleanup()});

test('failed cleanup retains session and offers explicit retry',async()=>{setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);globalThis.fetch=async(url)=>url.endsWith('/session')?reply({ok:true,...details}):reply({error:'Удаление не подтверждено',cleanupPending:true},503);show();await screen.findByText('25432');fireEvent.click(screen.getByText('Удалить базу и контейнер'));await screen.findByText('Удаление не подтверждено');assert.equal(window.sessionStorage.getItem('academy.postgres.docker.session.v1'),token);assert.ok(screen.getByText('Удалить базу и контейнер'));cleanup()});

test('restoration asks confirmation, sends archive bytes and blocks SQL on uncertain result',async()=>{setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);const bytes=new Uint8Array([80,71,68,77,80,1]).buffer;let restored,uncertain=false;globalThis.fetch=async(url,options)=>{if(url.endsWith('/session'))return reply({ok:true,...details,restoreUncertain:uncertain});if(url.endsWith('/restore')){restored=options;uncertain=true;return reply({error:'Результат восстановления неизвестен',restoreUncertain:true},503)}return reply({ok:true})};show();await screen.findByText('Восстановить архив');const input=screen.getByText('Восстановить архив').querySelector('input');fireEvent.change(input,{target:{files:[{size:6,arrayBuffer:async()=>bytes}]}});await screen.findByText('Результат восстановления неизвестен');assert.equal(restored.headers['X-Academy-Session'],token);assert.equal(restored.headers['X-Academy-Confirm'],'yes');assert.deepEqual(restored.body,bytes);assert.ok(screen.getByText(/Удалите контейнер и создайте новую базу/));assert.equal(screen.queryByText('SQL-клиент: два подключения'),null);fireEvent.click(screen.getByText('Проверить подключение'));await screen.findByText(/Удалите контейнер и создайте новую базу/);cleanup()});

test('archive export downloads binary response without putting credentials into URL',async()=>{setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);let sent;globalThis.URL.createObjectURL=()=> 'blob:test';globalThis.URL.revokeObjectURL=()=>{};const click=dom.window.HTMLAnchorElement.prototype.click;dom.window.HTMLAnchorElement.prototype.click=function(){};try{globalThis.fetch=async(url,options)=>{if(url.endsWith('/session'))return reply({ok:true,...details});sent={url,options};return {ok:true,blob:async()=>new Blob(['PGDMP'])}};show();await screen.findByText('Скачать архив PostgreSQL');fireEvent.click(screen.getByText('Скачать архив PostgreSQL'));await screen.findByText(/Архив передан браузеру/);assert.equal(sent.url,'/api/docker-postgres/archive');assert.equal(JSON.parse(sent.options.body).session,token)}finally{dom.window.HTMLAnchorElement.prototype.click=click;cleanup()}});

test('local snapshots can be listed, saved, restored and explicitly deleted',async()=>{setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);let list=[],calls=[];const item={id:'11111111-1111-4111-8111-111111111111',created:'2026-01-01T00:00:00.000Z',size:7,validFile:true};globalThis.fetch=async(url,options)=>{const action=url.split('/').at(-1);const body=JSON.parse(options.body);calls.push({url,body});if(url.includes('/postgres-snapshots/')){if(action==='list')return reply({snapshots:list});if(action==='save'){list=[item];return reply({ok:true,snapshot:item})}if(action==='restore')return reply({ok:true});if(action==='delete'){list=[];return reply({ok:true})}}if(action==='session')return reply({ok:true,...details});return reply({ok:true})};show();await screen.findByText('Снимков пока нет.');fireEvent.click(screen.getByText('Сохранить локальный снимок'));await screen.findByText(/11111111-1111-4111/);assert.ok(calls.some(c=>c.url.endsWith('/save')&&c.body.confirmed&&c.body.session===token));fireEvent.click(screen.getByText('Восстановить снимок'));await screen.findByText(/Восстановление завершено/);assert.ok(calls.some(c=>c.url.endsWith('/restore')&&c.body.id===item.id&&c.body.confirmed));fireEvent.click(screen.getByText('Удалить снимок'));await screen.findByText('Снимков пока нет.');assert.ok(calls.some(c=>c.url.endsWith('/delete')&&c.body.confirmed));cleanup()});

test('recovery is explicitly confirmed and status is refreshed',async()=>{setup();let pending=true,confirmed=false;globalThis.fetch=async(url,options)=>{if(url.endsWith('/list'))return reply({snapshots:[]});if(url.endsWith('/status'))return reply(pending?{available:false,recoveryPending:true,message:'Найдена незавершённая база'}:{available:true});if(url.endsWith('/recover')){confirmed=JSON.parse(options.body).confirmed;pending=false;return reply({ok:true})}throw Error(url)};show();fireEvent.click(await screen.findByText('Очистить незавершённую базу'));await screen.findByText('Образ postgres:17 доступен');assert.equal(confirmed,true);cleanup()});

test('failed cleanup disables database operations without discarding an unsaved SQL draft',async()=>{
 setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);
 const original=dom.window.Storage.prototype.setItem;
 dom.window.Storage.prototype.setItem=function(key,value){if(key==='academy.postgres.docker.queries.v1')throw Error('storage unavailable');return original.call(this,key,value)};
 try{
  globalThis.fetch=async(url)=>{if(url.endsWith('/session'))return reply({ok:true,...details});if(url.endsWith('/stop'))return reply({error:'Удаление не подтверждено',cleanupPending:true},503);if(url.endsWith('/list'))return reply({snapshots:[]});throw Error(url)};
  show();await screen.findByText('SQL-клиент: два подключения');const editor=screen.getAllByRole('textbox')[0];fireEvent.change(editor,{target:{value:'SELECT 42;'}});
  await screen.findByText('Черновики не сохранены в текущей вкладке. Выгрузите SQL в файл.');
  fireEvent.click(screen.getByText('Удалить базу и контейнер'));await screen.findByText(/Встроенная работа с базой заблокирована/);
  assert.ok(screen.getByDisplayValue('SELECT 42;'));assert.equal(screen.getByText('Выполнить A').disabled,true);
  assert.equal(screen.getByText('Выгрузить SQL A').disabled,false);assert.equal(screen.queryByText('25432'),null);
  assert.equal(window.sessionStorage.getItem('academy.postgres.docker.session.v1'),token);
 }finally{dom.window.Storage.prototype.setItem=original;cleanup()}
});

test('cleanup-only session remains visible after reload without connection credentials',async()=>{
 setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);
 globalThis.fetch=async(url)=>{if(url.endsWith('/session'))return reply({ok:true,cleanupPending:true});if(url.endsWith('/list'))return reply({snapshots:[]});throw Error(url)};
 show();await screen.findByText(/Встроенная работа с базой заблокирована/);
 assert.equal(screen.queryByText('Параметры подключения'),null);assert.ok(screen.getByText('Удалить базу и контейнер'));
 assert.equal(window.sessionStorage.getItem('academy.postgres.docker.session.v1'),token);cleanup();
});

test('cleanup indication from SQL in another tab disables operations but retains draft',async()=>{
 setup();window.sessionStorage.setItem('academy.postgres.docker.session.v1',token);
 globalThis.fetch=async(url)=>{if(url.endsWith('/session'))return reply({ok:true,...details});if(url.endsWith('/list'))return reply({snapshots:[]});if(url.endsWith('/query'))return reply({error:'Очистка не подтверждена',cleanupPending:true},409);throw Error(url)};
 show();await screen.findByText('SQL-клиент: два подключения');fireEvent.click(screen.getByText('Выполнить A'));
 await screen.findByText(/Встроенная работа с базой заблокирована/);
 assert.equal(screen.getByText('Выполнить A').disabled,true);assert.equal(screen.getByText('Выгрузить SQL A').disabled,false);assert.ok(screen.getByDisplayValue('SELECT version();'));
 cleanup();
});

test('legacy recovery asks for manual Docker review before cleanup by name',async()=>{
 setup();let prompt='',recoveryCalls=0;globalThis.confirm=message=>{prompt=message;return false};
 globalThis.fetch=async(url)=>{if(url.endsWith('/list'))return reply({snapshots:[]});if(url.endsWith('/status'))return reply({available:false,recoveryPending:true,identityUnbound:true,message:'Журнал не содержит ID контейнера.'});if(url.endsWith('/recover'))recoveryCalls++;throw Error(url)};
 show();fireEvent.click(await screen.findByText('Очистить незавершённую базу'));
 assert.match(prompt,/нет ID контейнера/);assert.match(prompt,/проверьте Docker Desktop/);assert.equal(recoveryCalls,0);cleanup();
});
