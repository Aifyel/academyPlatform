import React,{useCallback,useRef,useState} from 'react';
import {Code2} from 'lucide-react';
import {lessonExercises} from '../shared/lesson-exercises.js';
import {designCaseForLesson} from '../shared/design-lesson-cases.js';
import ExerciseEditor from './ExerciseEditor.jsx';
export default function LessonPractice({lesson,initialExerciseId,onDirtyChange,onOpenDesignLab,onOpenDesignCases,onOpenSqlAssignments,onOpenSqlPlayground,EditorComponent=ExerciseEditor,...props}){
 const exercises=lessonExercises(lesson);const [selected,setSelected]=useState(()=>exercises.some(e=>e.id===initialExerciseId)?initialExerciseId:exercises[0]?.id||'');const dirty=useRef(false);
 const exercise=exercises.find(e=>e.id===selected);
 const markDirty=useCallback(value=>{dirty.current=value;onDirtyChange(value)},[onDirtyChange]);
 const change=event=>{const id=event.target.value;if(id===selected||!exercises.some(e=>e.id===id))return;if(dirty.current&&!confirm('Есть несохранённый код или незавершённая операция. Переключение может привести к потере изменений. Продолжить?'))return;dirty.current=false;onDirtyChange(false);setSelected(id)};
 if(!exercise&&lesson.module==='system-design')return <div className="empty"><Code2 size={28}/><h3>Практика System Design</h3><p>Создайте и сохраните схему в лаборатории, затем выберите кейс и заполните самостоятельную проверку. Платформа не оценивает корректность схемы автоматически.</p><div className="daily-actions"><button className="outline-btn" onClick={onOpenDesignLab}>Открыть System Design Lab</button><button className="primary-btn" onClick={()=>onOpenDesignCases?.(designCaseForLesson(lesson.id))}>{designCaseForLesson(lesson.id)?'Открыть связанный кейс':'Открыть кейсы System Design'}</button></div></div>;
 if(!exercise&&lesson.module==='postgresql')return <div className="empty"><Code2 size={28}/><h3>Практика SQL и PostgreSQL</h3><p>Задания проверяют один SELECT или WITH на наборах PostgreSQL в Docker. Транзакции и изменения данных автоматически не оцениваются. Выполняйте только доверенный SQL: изоляция не проверена.</p><div className="daily-actions"><button className="outline-btn" onClick={onOpenSqlPlayground}>Открыть SQL Playground</button><button className="primary-btn" onClick={onOpenSqlAssignments}>Открыть SQL-задания</button></div></div>;
 if(!exercise)return <div className="empty"><Code2 size={28}/><h3>Практическое задание готовится</h3><p>Для этой главы автоматическая практика пока не опубликована.</p></div>;
 return <>{exercises.length>1&&<div className="panel"><label>Упражнение главы <select aria-label="Упражнение главы" value={selected} onChange={change}>{exercises.map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select></label><p className="muted">У каждого упражнения отдельные черновик и история проверок.</p></div>}<EditorComponent key={exercise.id} exercise={exercise} onDirtyChange={markDirty} {...props}/></>;
}
