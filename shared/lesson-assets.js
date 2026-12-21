// Identifiers are paths below content/lesson-assets, never URLs or host paths.
export function validLessonAssetPath(value){
 if(typeof value!=='string'||value.length>160||!value.isWellFormed())return false;
 const parts=value.split('/');if(parts.length<1||parts.length>5)return false;
 if(parts.some(p=>p.length>64||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))return false;
 return parts.slice(0,-1).every(p=>/^[a-z0-9][a-z0-9_-]*$/.test(p))&&/^[a-z0-9][a-z0-9_-]*\.png$/.test(parts.at(-1));
}
