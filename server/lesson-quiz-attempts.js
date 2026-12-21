import {validateLessonQuiz,gradeLessonQuiz,publicLessonQuiz,MAX_QUIZ_SNAPSHOT_BYTES} from '../shared/lesson-quiz.js';
import {validLessonId} from '../shared/lesson-id.js';
export {MAX_QUIZ_SNAPSHOT_BYTES};
export const MAX_LESSON_QUIZ_ATTEMPTS=1000,MAX_LESSON_QUIZ_BYTES=8*1024*1024;
export const validQuizAttemptId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export function validQuizAttempt(row){
 if(!row||!validQuizAttemptId(row.id)||!validLessonId(row.lesson)||typeof row.snapshot!=='string'||!Number.isSafeInteger(row.bytes)||row.bytes!==Buffer.byteLength(row.snapshot,'utf8')||row.bytes>MAX_QUIZ_SNAPSHOT_BYTES||typeof row.created!=='string'||row.created.length>40||!Number.isFinite(Date.parse(row.created)))return false;
 let snapshot;try{snapshot=JSON.parse(row.snapshot)}catch{return false}if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)||Object.keys(snapshot).sort().join(',')!=='answers,quiz'||validateLessonQuiz(snapshot.quiz))return false;
 return gradeLessonQuiz(snapshot.quiz,{revision:snapshot.quiz.revision,answers:snapshot.answers}).status===200;
}
export function quizAttemptView(row){const snapshot=JSON.parse(row.snapshot),result=gradeLessonQuiz(snapshot.quiz,{revision:snapshot.quiz.revision,answers:snapshot.answers}).result;return {id:row.id,lesson:row.lesson,created:row.created,quiz:publicLessonQuiz(snapshot.quiz),answers:snapshot.answers,result}}
export function sameQuizRequest(row,body){const saved=JSON.parse(row.snapshot);return body?.revision===saved.quiz.revision&&Array.isArray(body.answers)&&body.answers.length===saved.answers.length&&body.answers.every((a,i)=>a?.id===saved.answers[i].id&&a?.answer===saved.answers[i].answer)}
