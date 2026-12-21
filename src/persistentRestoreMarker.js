// This marker is a warning, not a transaction journal or proof of server state.
const KEY='academy.postgres.persistent.restore-pending.v1';
export function readPersistentRestoreMarker(){
 try{return sessionStorage.getItem(KEY)!==null}catch{return true}
}
export function markPersistentRestore(id){
 try{sessionStorage.setItem(KEY,id);return true}catch{return false}
}
export function clearPersistentRestore(id){
 try{if(sessionStorage.getItem(KEY)!==id)return false;sessionStorage.removeItem(KEY);return true}catch{return false}
}
export function forgetPersistentRestore(){
 try{sessionStorage.removeItem(KEY);return true}catch{return false}
}
