import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,sessionStorage:dom.window.sessionStorage,IS_REACT_ACT_ENVIRONMENT:true});
window.scrollTo=()=>{};
const catalog={modules:[{id:'basics',number:'01',title:'Основы',description:'Описание',lessons:['functions']},{id:'collections',number:'02',title:'Коллекции',description:'Описание',lessons:['slices']}],lessons:[
 {id:'functions',number:'01.01',module:'basics',title:'Первая глава',summary:'Описание',minutes:20,goals:[],content:{version:1,blocks:[{type:'paragraph',parts:[{type:'text',text:'Текст главы'}]}]},question:{prompt:'Вопрос?',options:['Да','Нет']},exercises:[]},
 {id:'slices',number:'02.01',module:'collections',title:'Вторая глава',summary:'Описание',minutes:20,goals:[],content:{version:1,blocks:[{type:'paragraph',parts:[{type:'text',text:'Текст'}]}]},question:{prompt:'Вопрос?',options:['Да','Нет']},exercises:[]}]};
const state={settings:[],progress:[{lesson:'functions',completed:1}],reviews:[],bookmarks:[],solved:[],practiceCompletions:[]};
const reply=data=>({ok:true,status:200,headers:new Headers(),json:async()=>data});
const fakeFetch=async url=>{const path=String(url);if(path==='/api/catalog')return reply(catalog);if(path==='/api/state')return reply(state);if(path==='/api/runner')return reply({available:false});if(path==='/api/backup/generation')return reply({generation:'11111111-1111-4111-8111-111111111111'});if(path.startsWith('/api/notes/'))return reply({text:'',updated:null});if(path==='/api/diagnostic/attempts')return reply([]);if(path==='/api/exams'||path==='/api/exam-sessions')return reply([]);if(path.startsWith('/api/daily-plans/'))return reply({version:0,items:[],minutes:30});return reply({})};
window.fetch=fakeFetch;globalThis.fetch=fakeFetch;
globalThis.confirm=()=>true;
const React=(await import('react')).default;
const {render,screen,fireEvent,cleanup,waitFor}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const {App}=await vite.ssrLoadModule('/src/main.jsx');
after(async()=>{cleanup();await vite.close();dom.window.close()});

test('app shell exposes skip link, global search and sidebar progress',async()=>{
 render(React.createElement(App));
 await screen.findByText('Продолжить обучение');
 const skip=screen.getByRole('link',{name:'Перейти к содержанию'});
 assert.equal(skip.getAttribute('href'),'#main-content');assert.ok(document.getElementById('main-content'));
 const bar=screen.getByRole('progressbar',{name:'Общий прогресс обучения'});
 assert.equal(bar.getAttribute('aria-valuenow'),'50');assert.ok(screen.getByText('1 из 2 глав'));
 const input=screen.getByLabelText('Поиск главы или модуля');
 window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
 assert.equal(document.activeElement,input);
 fireEvent.change(input,{target:{value:'Вторая'}});
 fireEvent.submit(document.querySelector('.top-search'));
 await waitFor(()=>assert.equal(screen.getByPlaceholderText('Найти модуль или главу').value,'Вторая'));
 assert.ok(screen.getByText('Вторая глава'));
 cleanup();
});
