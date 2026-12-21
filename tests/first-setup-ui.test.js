import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,sessionStorage:dom.window.sessionStorage,IS_REACT_ACT_ENVIRONMENT:true});
window.scrollTo=()=>{};
const catalog={modules:[{id:'basics',number:'01',title:'Основы',description:'Описание',lessons:['functions']}],lessons:[
 {id:'functions',number:'01.01',module:'basics',title:'Первая глава',summary:'Описание',minutes:20,goals:[],content:{version:1,blocks:[{type:'paragraph',parts:[{type:'text',text:'Текст главы'}]}]},question:{prompt:'Вопрос?',options:['Да','Нет']},exercises:[]}]};
const state={settings:[],progress:[],reviews:[],bookmarks:[],solved:[],practiceCompletions:[]};
const reply=data=>({ok:true,status:200,headers:new Headers(),json:async()=>data});
let runnerState={available:false,canDownload:true,reason:'image_missing',image:'golang:1.26',message:'Не удалось найти образ golang:1.26'};
let setupCompleted=false,completedPayload=null,postgresStatus={available:true};
const fakeFetch=async(url,opts={})=>{
 const path=String(url),method=opts.method||'GET';
 if(path==='/api/catalog')return reply(catalog);
 if(path==='/api/state')return reply(state);
 if(path==='/api/runner')return reply(runnerState);
 if(path==='/api/first-setup')return reply({completed:setupCompleted,setup:null});
 if(path==='/api/first-setup/complete'&&method==='POST'){completedPayload=JSON.parse(opts.body);setupCompleted=true;return reply({completed:true,setup:{version:1,completed:true,completedAt:new Date().toISOString(),...completedPayload}})}
 if(path==='/api/docker-postgres/status')return reply(postgresStatus)
 if(path==='/api/backup/generation')return reply({generation:'11111111-1111-4111-8111-111111111111'});
 if(path.startsWith('/api/notes/'))return reply({text:'',updated:null});
 if(path==='/api/diagnostic/attempts')return reply([]);
 if(path==='/api/exams'||path==='/api/exam-sessions')return reply([]);
 if(path.startsWith('/api/daily-plans/'))return reply({version:0,items:[],minutes:30});
 return reply({});
};
window.fetch=fakeFetch;globalThis.fetch=fakeFetch;
globalThis.confirm=()=>true;
const React=(await import('react')).default;
const {render,screen,fireEvent,cleanup,waitFor}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const {App}=await vite.ssrLoadModule('/src/main.jsx');
after(async()=>{cleanup();await vite.close();dom.window.close()});

test('first-run wizard checks Docker and PostgreSQL, saves results and closes',async()=>{
 render(React.createElement(App));
 const dialog=await screen.findByRole('dialog');
 assert.match(dialog.textContent,/Первая настройка/);
 assert.ok(screen.getByText('Docker работает, но образ Go ещё не загружен.'));
 assert.ok(screen.getByRole('button',{name:/Загрузить образ Go/}));
 runnerState={available:true,status:'Ready',image:'golang:1.26',message:'Docker Runner включён.'};
 fireEvent.click(screen.getByRole('button',{name:/Проверить подключение/}));
 await screen.findByText('Docker работает, образ Go уже на месте.');
 assert.ok(screen.getByText(/Go Runner готов/));
 await waitFor(()=>assert.equal(screen.getByRole('button',{name:/Проверить PostgreSQL/}).disabled,false));fireEvent.click(screen.getByRole('button',{name:/Проверить PostgreSQL/}));
 await screen.findByText(/Образ PostgreSQL найден/);
 fireEvent.click(screen.getByRole('button',{name:/Завершить настройку/}));
 await waitFor(()=>assert.ok(completedPayload));
 await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));
 assert.deepEqual(completedPayload,{dockerAvailable:true,goReady:true,postgresReady:true,skipped:[]});
 assert.ok(screen.getByText('Продолжить обучение'));
 cleanup();
});

test('completed first setup does not show the wizard on later launches',async()=>{
 render(React.createElement(App));
 await screen.findByText('Продолжить обучение');
 assert.equal(screen.queryByRole('dialog'),null);
 cleanup();
});
