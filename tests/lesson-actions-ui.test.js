import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const React=(await import('react')).default;
const {render,screen,fireEvent,waitFor,cleanup,act}=await import('@testing-library/react');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
const {BookmarkControl,CompleteTheory,LessonQuiz}=await vite.ssrLoadModule('/src/LessonActions.jsx');
after(async()=>{cleanup();await vite.close();dom.window.close()});
const reply=data=>({ok:true,json:async()=>data});
const lesson={id:'first',question:{prompt:'Вопрос первой главы',options:['Один','Два']}};

test('late quiz result cannot appear in another lesson',async()=>{
 let resolve,refreshes=0;globalThis.fetch=async()=>new Promise(r=>resolve=r);
 const view=render(React.createElement(LessonQuiz,{key:'first',lesson,refresh:async()=>refreshes++}));fireEvent.click(screen.getByLabelText('Один'));fireEvent.click(screen.getByText('Проверить ответ'));
 assert.equal(screen.getByLabelText('Два').disabled,true);view.rerender(React.createElement(LessonQuiz,{key:'second',lesson:{id:'second',question:{prompt:'Другой вопрос',options:['А','Б']}},refresh:async()=>refreshes++}));
 await act(async()=>resolve(reply({correct:true,explanation:'Старый ответ'})));assert.ok(screen.getByText('Другой вопрос'));assert.equal(screen.queryByText('Старый ответ'),null);assert.equal(refreshes,1);cleanup();
});

test('quiz preserves confirmed feedback if refreshing progress fails',async()=>{
 globalThis.fetch=async()=>reply({correct:true,explanation:'Объяснение'});render(React.createElement(LessonQuiz,{lesson,refresh:async()=>{throw Error('offline')}}));fireEvent.click(screen.getByLabelText('Один'));fireEvent.click(screen.getByText('Проверить ответ'));await screen.findByText(/прогресс не обновился/);assert.ok(screen.getByText(/Объяснение/));cleanup();
});

test('completion cannot navigate after the component leaves the screen',async()=>{
 let resolve,navigations=0;globalThis.fetch=async()=>new Promise(r=>resolve=r);const view=render(React.createElement(CompleteTheory,{lesson:'first',refresh:async()=>{},onComplete:()=>navigations++}));
 fireEvent.click(screen.getByText('Отметить теорию изученной'));view.unmount();await act(async()=>resolve(reply({ok:true})));assert.equal(navigations,0);cleanup();
});

test('bookmark failure retries the same desired state even if first response was lost',async()=>{
 let writes=[],bookmarked=false,fail=true;globalThis.fetch=async(_url,opts)=>{const body=JSON.parse(opts.body);writes.push(body);bookmarked=body.bookmarked;if(fail){fail=false;throw Error('response lost')}return reply({bookmarked})};
 render(React.createElement(BookmarkControl,{lesson:'first',bookmarked:false,refresh:async()=>{}}));fireEvent.click(screen.getByText('В закладки'));await screen.findByText(/Не удалось подтвердить/);assert.equal(bookmarked,true);
 fireEvent.click(screen.getByText('Повторить'));await waitFor(()=>assert.equal(writes.length,2));assert.deepEqual(writes,[{bookmarked:true},{bookmarked:true}]);cleanup();
});

test('completion stops transition on failed refresh and allows safe retry',async()=>{
 let calls=0,refreshes=0,nav=0;globalThis.fetch=async()=>{calls++;return reply({ok:true})};render(React.createElement(CompleteTheory,{lesson:'first',onComplete:()=>nav++,refresh:async()=>{if(++refreshes===1)throw Error('offline')}}));
 fireEvent.click(screen.getByText('Отметить теорию изученной'));await screen.findByText(/прогресс не обновился/);assert.equal(nav,0);fireEvent.click(screen.getByText('Отметить теорию изученной'));await waitFor(()=>assert.equal(nav,1));assert.equal(calls,2);cleanup();
});
