import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,sessionStorage:dom.window.sessionStorage,IS_REACT_ACT_ENVIRONMENT:true});
window.scrollTo=()=>{};
const first={id:'functions',number:1,module:'basics',title:'Первая глава',summary:'Описание',minutes:20,goals:[],question:{prompt:'Выберите ответ',options:['Первый вариант','Второй вариант']}};
const second={id:'next',number:2,module:'basics',title:'Вторая глава',summary:'Описание',minutes:20,goals:[],question:{prompt:'Другой вопрос',options:['Да','Нет']}};
const catalog={modules:[{id:'basics',number:1,title:'Основы',description:'Описание',lessons:['functions','next']}],lessons:[first,second]};
const state={settings:[],progress:[],reviews:[],bookmarks:[],solved:[],practiceCompletions:[]};
const reply=data=>({ok:true,status:200,headers:new Headers(),json:async()=>data});
const fakeFetch=async url=>{const path=String(url);if(path==='/api/catalog')return reply(catalog);if(path==='/api/state')return reply(state);if(path==='/api/runner')return reply({available:false});if(path==='/api/backup/generation')return reply({generation:'11111111-1111-4111-8111-111111111111'});if(path.startsWith('/api/notes/'))return reply({text:'',updated:null});if(path==='/api/diagnostic/attempts')return reply([]);if(path==='/api/exams'||path==='/api/exam-sessions')return reply([]);if(path.startsWith('/api/daily-plans/'))return reply({version:0,items:[],minutes:30});return reply({})};
window.fetch=fakeFetch;globalThis.fetch=fakeFetch;
const React=(await import('react')).default;
const {render,screen,fireEvent,cleanup,waitFor}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const {App}=await vite.ssrLoadModule('/src/main.jsx');
after(async()=>{cleanup();await vite.close();dom.window.close()});

test('unfinished quiz stays in the lesson when navigation is declined and survives tab switches',async()=>{
 let allow=false,confirms=0;globalThis.confirm=()=>{confirms++;return allow};render(React.createElement(App));await screen.findByText('Продолжить обучение');fireEvent.click(screen.getByText('Продолжить обучение'));fireEvent.click(await screen.findByRole('button',{name:/Мини-тест/}));fireEvent.click(screen.getByLabelText('Первый вариант'));fireEvent.click(screen.getByRole('button',{name:/Материал/}));fireEvent.click(screen.getByRole('button',{name:/Мини-тест/}));assert.equal(screen.getByLabelText('Первый вариант').checked,true);
 const event=new window.Event('beforeunload',{cancelable:true});window.dispatchEvent(event);assert.equal(event.defaultPrevented,true);
 fireEvent.click(screen.getByText('← Все модули'));assert.equal(confirms,1);assert.ok(screen.getByText('Выберите ответ'));assert.equal(screen.getByLabelText('Первый вариант').checked,true);
 allow=true;fireEvent.click(screen.getByText('← Все модули'));await screen.findByPlaceholderText('Найти модуль или главу');assert.equal(confirms,2);cleanup();
});

test('opening the next lesson warns about answers even after leaving the quiz tab',async()=>{let allow=false,count=0;globalThis.confirm=()=>{count++;return allow};render(React.createElement(App));await screen.findByText('Продолжить обучение');fireEvent.click(screen.getByText('Продолжить обучение'));fireEvent.click(await screen.findByRole('button',{name:/Мини-тест/}));fireEvent.click(screen.getByLabelText('Первый вариант'));fireEvent.click(screen.getByRole('button',{name:/Материал/}));fireEvent.click(screen.getByText(/Следующая глава: Вторая глава/));assert.equal(count,1);fireEvent.click(screen.getByRole('button',{name:/Мини-тест/}));assert.equal(screen.getByLabelText('Первый вариант').checked,true);fireEvent.click(screen.getByRole('button',{name:/Материал/}));allow=true;fireEvent.click(screen.getByText(/Следующая глава: Вторая глава/));await waitFor(()=>assert.ok(screen.getByText('Другой вопрос',{selector:'h2'})));assert.equal(count,2);cleanup()});
