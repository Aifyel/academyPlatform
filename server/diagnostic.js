// Validate historical snapshots without relying on a possibly changed course catalogue.
export function validDiagnosticSnapshot(value){
 const text=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max;
 return !!value && typeof value==='object' && !Array.isArray(value) && text(value.moduleTitle,200) && Array.isArray(value.results) && value.results.length>0 && value.results.length<=100 && value.results.every(r=>r && typeof r==='object' && !Array.isArray(r) && text(r.lesson,100) && /^[\w-]+$/.test(r.lesson) && text(r.title,200) && typeof r.correct==='boolean' && text(r.explanation,5000)) && new Set(value.results.map(r=>r.lesson)).size===value.results.length && (value.requestAnswers===undefined || (Array.isArray(value.requestAnswers) && value.requestAnswers.length===value.results.length && value.requestAnswers.every(a=>Number.isInteger(a)&&a>=0&&a<=1000)));
}
