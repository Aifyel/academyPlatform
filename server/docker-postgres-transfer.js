import {spawn} from 'node:child_process';
export const MAX_POSTGRES_ARCHIVE_BYTES=16*1024*1024;
export const isPostgresArchive=bytes=>Buffer.isBuffer(bytes)&&bytes.length>=5&&bytes.subarray(0,5).equals(Buffer.from('PGDMP'));
// Keep stdout binary and separate from stderr: pg_dump archives are not text.
export function transferCommand(program,args,{input,timeout=60000,maxOutput=MAX_POSTGRES_ARCHIVE_BYTES,signal,env=process.env}={}){
 return new Promise(resolve=>{
  if(signal?.aborted)return resolve({started:false,aborted:true,code:null});
  let child;try{child=spawn(program,args,{stdio:['pipe','pipe','pipe'],windowsHide:true,env})}catch{return resolve({started:false,failed:true,code:null})}
  let finished=false,aborted=false,timedOut=false,truncated=false,failed=false,total=0,chunks=[];
  let forceTimer,stopping=false;
  const destroyPipes=()=>{child.stdin.destroy();child.stdout.destroy();child.stderr.destroy()};
  const stop=()=>{
   if(stopping)return;stopping=true;
   if(child.exitCode!==null||child.signalCode!==null){destroyPipes();return}
   try{child.kill()}catch{}
   // A CLI that ignores the graceful signal must not block cancellation forever.
   // Wait for the local child to exit; this does not prove Docker stopped an exec.
   forceTimer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)try{child.kill('SIGKILL')}catch{}},1000);
  };
  child.once('exit',()=>{
   // A descendant can inherit the pipes after the CLI has exited. After an
   // unsuccessful transfer no output is useful, so do not wait on those pipes.
   if(stopping)destroyPipes()
  });
  const timer=setTimeout(()=>{timedOut=true;stop()},timeout);
  const abort=()=>{aborted=true;stop()};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  child.stdin.on('error',()=>{if(input!==undefined)failed=true});child.stdout.on('data',chunk=>{total+=chunk.length;if(total>maxOutput){truncated=true;chunks=[];stop()}else if(!truncated)chunks.push(chunk)});child.stderr.on('data',()=>{});
  child.on('error',()=>{failed=true});
  child.on('close',code=>{if(finished)return;finished=true;clearTimeout(timer);clearTimeout(forceTimer);signal?.removeEventListener('abort',abort);resolve({started:true,code,failed,aborted,timedOut,truncated,output:truncated?null:Buffer.concat(chunks,total)})});
  child.stdin.end(input);
 });
}
