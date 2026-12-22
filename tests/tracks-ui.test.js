import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,sessionStorage:dom.window.sessionStorage,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true});
window.scrollTo=()=>{};
const lesson=(id,module,title)=>({id,number:'01.01',module,title,summary:'Описание',minutes:20,goals:[],content:{version:1,blocks:[{type:'paragraph',parts:[{type:'text',text:'Текст главы'}]}]},question:{prompt:'Вопрос?',options:['А','Б','В'],answer:0,explanation:'Так'}});
const catalog={modules:[
 {id:'basics',number:'01',title:'Основы Go',description:'Go',lessons:['go-chapter']},
 {id:'postgresql',number:'02',title:'PostgreSQL и SQL',description:'SQL',lessons:['sql-chapter']},
 {id:'system-design',number:'03',title:'System Design',description:'SD',lessons:['sd-chapter']},
 {id:'interviews',number:'04',title:'Подготовка к собеседованиям',description:'Интервью',lessons:['interview-chapter']},
 {id:'algorithms',number:'05',title:'Алгоритмы и задачи с собеседований',description:'Алгоритмы',lessons:['algo-chapter']},
],lessons:[
 lesson('go-chapter','basics','Глава Go'),
 lesson('sql-chapter','postgresql','Глава SQL'),
 lesson('sd-chapter','system-design','Глава проектирования'),
 lesson('interview-chapter','interviews','Глава подготовки'),
 lesson('algo-chapter','algorithms','Глава алгоритмов'),
]};
const state={settings:[],progress:[],reviews:[],bookmarks:[],solved:[],practiceCompletions:[]};
const reply=data=>({ok:true,status:200,headers:new Headers(),json:async()=>data});
const fakeFetch=async url=>{const path=String(url);if(path==='/api/catalog')return reply(catalog);if(path==='/api/state')return reply(state);if(path==='/api/runner')return reply({available:false});if(path==='/api/first-setup')return reply({completed:true});return reply({ok:true})};
window.fetch=fakeFetch;globalThis.fetch=fakeFetch;
globalThis.confirm=()=>true;
const React=(await import('react')).default;
const {render,screen,fireEvent,cleanup,waitFor}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const {App}=await vite.ssrLoadModule('/src/main.jsx');
after(async()=>{cleanup();await vite.close();dom.window.close()});

test('sidebar exposes five separate track tabs and modules view follows them',async()=>{
 render(React.createElement(App));
 await screen.findByText('Продолжить обучение');
 for(const label of ['Go','SQL','System Design','Собеседования','Алгоритмы и задачи'])
  assert.ok(screen.getByRole('button',{name:label}),label);
 fireEvent.click(screen.getByRole('button',{name:'SQL'}));
 await waitFor(()=>assert.ok(screen.getByText('Глава SQL')));
 assert.equal(screen.queryByText('Глава Go'),null);
 assert.equal(screen.queryByText('Глава алгоритмов'),null);
 const algoTab=screen.getByRole('tab',{name:/Алгоритмы и задачи/});
 fireEvent.click(algoTab);
 await waitFor(()=>assert.ok(screen.getByText('Глава алгоритмов')));
 assert.equal(screen.queryByText('Глава SQL'),null);
 cleanup();
});
