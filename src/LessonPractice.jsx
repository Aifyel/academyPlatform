import React,{useCallback,useRef,useState} from 'react';
import {ArrowRight,CheckCircle2,Code2} from 'lucide-react';
import {lessonExercises} from '../shared/lesson-exercises.js';
import {designCaseForLesson} from '../shared/design-lesson-cases.js';
import ExerciseEditor from './ExerciseEditor.jsx';
import SystemDesignTask from './SystemDesignTask.jsx';
import InterviewTask from './InterviewTask.jsx';
export default function LessonPractice({lesson,initialExerciseId,onDirtyChange,onOpenDesignLab,onOpenDesignCases,onOpenSqlAssignments,onOpenSqlPlayground,EditorComponent=ExerciseEditor,solved=[],onGoToQuiz,...props}){
 const exercises=lessonExercises(lesson);const [selected,setSelected]=useState(()=>exercises.some(e=>e.id===initialExerciseId)?initialExerciseId:exercises[0]?.id||'');const dirty=useRef(false);
 const exercise=exercises.find(e=>e.id===selected);
 const solvedSet=new Set((Array.isArray(solved)?solved:[]).map(item=>typeof item==='string'?item:item?.exercise).filter(Boolean));
 const currentIndex=exercises.findIndex(e=>e.id===selected);
 const nextExercise=currentIndex>=0?exercises[currentIndex+1]:null;
 const currentSolved=!!exercise&&solvedSet.has(exercise.id);
 const markDirty=useCallback(value=>{dirty.current=value;onDirtyChange(value)},[onDirtyChange]);
 const selectExercise=id=>{if(id===selected||!exercises.some(e=>e.id===id))return;if(dirty.current&&!confirm('Есть несохранённый код или незавершённая операция. Переключение может привести к потере изменений. Продолжить?'))return;dirty.current=false;onDirtyChange(false);setSelected(id)};
 if(!exercise&&lesson.module==='interviews')return <InterviewTask lesson={lesson} onDirtyChange={markDirty}/>;
 if(!exercise&&lesson.module==='system-design')return <SystemDesignTask lesson={lesson} onDirtyChange={markDirty} onOpenDesignLab={onOpenDesignLab} onOpenDesignCase={designCaseForLesson(lesson.id)?()=>onOpenDesignCases?.(designCaseForLesson(lesson.id)):null}/>;
 if(!exercise&&lesson.module==='postgresql')return <div className="empty"><Code2 size={28}/><h3>Практика SQL и PostgreSQL</h3><p>Задания проверяют один SELECT или WITH на наборах PostgreSQL в Docker. Транзакции и изменения данных автоматически не оцениваются. Выполняйте только доверенный SQL: изоляция не проверена.</p><div className="daily-actions"><button className="outline-btn" onClick={onOpenSqlPlayground}>Открыть SQL Playground</button><button className="primary-btn" onClick={onOpenSqlAssignments}>Открыть SQL-задания</button></div></div>;
 if(!exercise)return <div className="empty"><Code2 size={28}/><h3>Практическое задание готовится</h3><p>Для этой главы автоматическая практика пока не опубликована.</p></div>;
 return <>{exercises.length>1&&<div className="panel practice-steps"><div className="practice-steps-head"><div><div className="lesson-label">ЗАДАЧИ ПО ШАГАМ</div><h2>Серия задач главы</h2><p className="muted">Решайте по порядку: сначала разминка на новое знание, затем основная задача и проверка на граничных случаях.</p></div><span>Решено {exercises.filter(e=>solvedSet.has(e.id)).length} из {exercises.length}</span></div><ol>{exercises.map((e,index)=><li key={e.id}><button type="button" className={'practice-step'+(e.id===selected?' active':'')+(solvedSet.has(e.id)?' solved':'')} aria-current={e.id===selected?'step':undefined} onClick={()=>selectExercise(e.id)}><span>Шаг {index+1}</span><strong>{e.title}</strong><small>{e.difficulty}</small>{solvedSet.has(e.id)&&<CheckCircle2 size={17} aria-label="Задача решена"/>}</button></li>)}</ol></div>}
 <EditorComponent key={exercise.id} exercise={exercise} onDirtyChange={markDirty} {...props}/>
 {currentSolved&&<div className="panel practice-next" role="status"><CheckCircle2 size={22}/><div><strong>{nextExercise?`Задача решена. Следующий шаг: ${nextExercise.title}`:'Все задачи главы решены.'}</strong><p>{nextExercise?'Новая задача использует только что отработанное знание — откройте её сразу, не откладывая.':'Дальше мини-тест главы: он проверит понимание без редактора кода.'}</p></div>{nextExercise?<button className="primary-btn" onClick={()=>selectExercise(nextExercise.id)}>Следующая задача <ArrowRight size={16}/></button>:onGoToQuiz&&<button className="primary-btn" onClick={onGoToQuiz}>Перейти к мини-тесту <ArrowRight size={16}/></button>}</div>}</>;
}
