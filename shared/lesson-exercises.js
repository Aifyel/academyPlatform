// A chapter's code practice is always its exercise list.
export function lessonExercises(lesson){
 return Array.isArray(lesson?.exercises)?lesson.exercises:[];
}
// Practice for these modules opens a separate lab rather than a Go exercise.
export function lessonHasPractice(lesson){return lessonExercises(lesson).length>0||lesson?.module==='system-design'||lesson?.module==='postgresql'||lesson?.module==='interviews'}
export function validateLessonExerciseIndex(catalog){
 const errors=[],ids=new Set();if(!Array.isArray(catalog?.lessons))return ['Нет списка глав'];
 for(const l of catalog.lessons){
  if(!l||typeof l!=='object'){errors.push('Некорректная глава');continue}
  if(l.exercise!==undefined||(l.exercises!==undefined&&(!Array.isArray(l.exercises)||l.exercises.length<1||l.exercises.length>20))){errors.push(`${l.id}: некорректный список упражнений`);continue}
  for(const e of lessonExercises(l)){
   if(!e||typeof e!=='object'||typeof e.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(e.id)||e.id==='playground'||ids.has(e.id)){errors.push(`${l.id}: некорректный или повторный ID упражнения`);continue}ids.add(e.id);
  }
 }
 return errors;
}
