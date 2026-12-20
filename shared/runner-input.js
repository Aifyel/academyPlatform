export const MAX_RUNNER_STDIN_BYTES=65536;
const encoder=new TextEncoder();
export function validRunnerStdin(value){return typeof value==='string'&&value.isWellFormed()&&encoder.encode(value).byteLength<=MAX_RUNNER_STDIN_BYTES}
export const MAX_RUNNER_ARGS=64,MAX_RUNNER_ARGS_BYTES=8192,MAX_RUNNER_ARGS_JSON_CHARS=50000;
export function validRunnerArgs(value){
 if(!Array.isArray(value)||value.length>MAX_RUNNER_ARGS)return false;
 let bytes=0;
 for(const arg of value){if(typeof arg!=='string'||!arg.isWellFormed()||arg.includes('\0'))return false;bytes+=encoder.encode(arg).byteLength;if(bytes>MAX_RUNNER_ARGS_BYTES)return false}
 return true;
}
export function parseRunnerArgs(text){
 if(typeof text!=='string'||text.length>MAX_RUNNER_ARGS_JSON_CHARS)return null;
 try{const value=JSON.parse(text);return validRunnerArgs(value)?value:null}catch{return null}
}
