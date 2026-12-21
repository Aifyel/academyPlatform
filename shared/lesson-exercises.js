// A chapter may use the legacy single exercise or the new exercise list, never both.
export function lessonExercises(lesson){
 if(Array.isArray(lesson?.exercises))return lesson.exercises;
 return lesson?.exercise?[lesson.exercise]:[];
}
// Practice for these modules opens a separate lab rather than a Go exercise.
export function lessonHasPractice(lesson){return lessonExercises(lesson).length>0||lesson?.module==='system-design'||lesson?.module==='postgresql'}
export function validateLessonExerciseIndex(catalog){
 const errors=[],ids=new Set();if(!Array.isArray(catalog?.lessons))return ['Нет списка глав'];
 for(const l of catalog.lessons){
  if(!l||typeof l!=='object'){errors.push('Некорректная глава');continue}
  if(l.exercises!==undefined&&(!Array.isArray(l.exercises)||l.exercises.length<1||l.exercises.length>20||!!l.exercise)){errors.push(`${l.id}: некорректный список упражнений`);continue}
  for(const e of lessonExercises(l)){
   if(!e||typeof e!=='object'||typeof e.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(e.id)||e.id==='playground'||ids.has(e.id)){errors.push(`${l.id}: некорректный или повторный ID упражнения`);continue}ids.add(e.id);
  }
 }
 return errors;
}
