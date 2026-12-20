import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup,act}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const Reviews=(await vite.ssrLoadModule('/src/Reviews.jsx')).default;
after(async()=>{cleanup();await vite.close();dom.window.close()});
const catalog={lessons:[{id:'functions',title:'Функции'},{id:'slices',title:'Срезы'}]};
const row={lesson:'functions',due:'2020-01-01T00:00:00.000Z',interval_index:0,revision:2};
const ev={id:10,lesson:'functions',action:'postpone1',due_before:'2020-01-01T00:00:00.000Z',due_after:'2020-01-02T00:00:00.000Z',interval_before:0,interval_after:0,revision:1,created:'2020-01-01T00:00:00.000Z'};
const base={reviews:[row],catalog,onOpen:()=>{},onModules:()=>{},refresh:async()=>{},onDirtyChange:()=>{}};
const reply=(data,ok=true)=>({ok,json:async()=>data});

test('review sends selected action with version and prevents concurrent submissions',async()=>{
 let resolve,requests=[],flags=[];globalThis.fetch=async(url,opts)=>{requests.push({url,opts});return new Promise(r=>resolve=r)};render(React.createElement(Reviews,{...base,onDirtyChange:v=>flags.push(v)}));
 fireEvent.click(screen.getByText('Отложить на день'));assert.equal(screen.getByText('Помню').disabled,true);assert.equal(flags.at(-1),true);assert.deepEqual(JSON.parse(requests[0].opts.body),{action:'postpone1',expectedDue:row.due,expectedInterval:0,expectedRevision:2});
 await act(async()=>resolve(reply({revision:3})));assert.equal(requests.length,1);assert.equal(flags.at(-1),false);cleanup();
});

test('failed refresh blocks new actions until schedule refresh succeeds',async()=>{
 let refreshes=0;globalThis.fetch=async()=>reply({ok:true});render(React.createElement(Reviews,{...base,refresh:async()=>{if(++refreshes===1)throw Error('offline')}}));
 fireEvent.click(screen.getByText('Помню'));await screen.findByText(/расписание не обновилось/);assert.equal(screen.getByText('Помню').disabled,true);fireEvent.click(screen.getByText('Обновить расписание'));await waitFor(()=>assert.equal(screen.getByText('Помню').disabled,false));cleanup();
});

test('future reviews cannot be answered, while reset requires confirmation',async()=>{
 let posts=0;globalThis.confirm=()=>false;globalThis.fetch=async()=>{posts++;return reply({})};render(React.createElement(Reviews,{...base,reviews:[{...row,due:'2999-01-01T00:00:00.000Z'}]}));
 assert.equal(screen.getByText('Помню').disabled,true);fireEvent.click(screen.getByText('Сбросить интервал'));assert.equal(posts,0);globalThis.confirm=()=>true;fireEvent.click(screen.getByText('Сбросить интервал'));await waitFor(()=>assert.equal(posts,1));cleanup();
});

test('history supports filtered cursor pages and confirmed deletion',async()=>{
 let calls=[],deleted=false;globalThis.confirm=()=>true;globalThis.fetch=async(url,opts)=>{calls.push(url);if(opts.method==='DELETE'){deleted=true;return reply({ok:true})}if(url.includes('before='))return reply([{...ev,id:1}]);return reply(Array.from({length:50},(_,i)=>({...ev,id:100-i}))) };
 render(React.createElement(Reviews,base));fireEvent.change(screen.getByLabelText('Глава'),{target:{value:'functions'}});fireEvent.click(screen.getByText('Загрузить историю'));await screen.findByText('Показать более ранние');fireEvent.click(screen.getByText('Показать более ранние'));await waitFor(()=>assert.ok(calls.some(x=>x.includes('lesson=functions')&&x.includes('before=51'))));await waitFor(()=>assert.equal(screen.getAllByText('Удалить запись').length,51));fireEvent.click(screen.getAllByText('Удалить запись')[0]);await screen.findByText(/Запись удалена/);assert.equal(deleted,true);assert.equal(screen.getAllByText('Удалить запись').length,50);cleanup();
});

test('uncertain history deletion preserves the record until refresh',async()=>{
 globalThis.confirm=()=>true;globalThis.fetch=async(_url,opts)=>{if(opts.method==='DELETE')throw Error('offline');return reply([ev])};render(React.createElement(Reviews,base));fireEvent.click(screen.getByText('Загрузить историю'));fireEvent.click(await screen.findByText('Удалить запись'));await screen.findByText(/Удаление не подтверждено/);assert.ok(screen.getByText('Удалить запись'));cleanup();
});
