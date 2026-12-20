import {validateGoProject} from './go-projects.js';
export const MAX_PROJECT_ATTEMPTS=50;
export const PROJECT_ATTEMPT_STATUSES=['Accepted','Wrong Answer','Compilation Error','Runtime Error','Time Limit Exceeded'];
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export function validateProjectAttempt(row){
 if(!row||!uuid(row.id)||!uuid(row.project_id)||typeof row.assignment_id!=='string'||!/^[a-z0-9-]{1,80}$/.test(row.assignment_id)||typeof row.assignment_title!=='string'||!row.assignment_title.trim()||row.assignment_title.length>20000||!row.assignment_title.isWellFormed())return false;
 let files;try{if(typeof row.files!=='string'||row.files.length>650000)return false;files=JSON.parse(row.files)}catch{return false}
 return !validateGoProject(row.project_title,files)&&PROJECT_ATTEMPT_STATUSES.includes(row.status)&&typeof row.message==='string'&&row.message.length<=1000&&row.message.isWellFormed()&&typeof row.output==='string'&&row.output.length<=20000&&row.output.isWellFormed()&&typeof row.created==='string'&&row.created.length<=40&&Number.isFinite(Date.parse(row.created));
}
