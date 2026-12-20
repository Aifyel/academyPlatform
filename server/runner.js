import {spawn} from 'node:child_process';
import {mkdtemp, writeFile, chmod, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

// Only a fixed image may be downloaded after explicit local confirmation.
const IMAGE = 'golang:1.26';
const MAX_OUTPUT=100_000;
const availableExercises = new Set(['sum-positive','playground']);

export function command(program,args,{timeout=5000,maxOutput=MAX_OUTPUT,env=process.env}={}) {
 return new Promise(resolve=>{
  let output='', settled=false, timedOut=false, truncated=false;
  let child;
  try { child=spawn(program,args,{stdio:['ignore','pipe','pipe'],windowsHide:true,env}); }
  catch { return resolve({code:null,output:'Не удалось запустить Docker',failed:true}); }
  const timer=setTimeout(()=>{timedOut=true;child.kill()},timeout);
  const collect=chunk=>{const value=chunk.toString();if(output.length<maxOutput)output+=value.slice(0,maxOutput-output.length);if(output.length>=maxOutput)truncated=true};
  child.stdout.on('data',collect); child.stderr.on('data',collect);
  const done=result=>{if(settled)return;settled=true;clearTimeout(timer);resolve({...result,output,truncated,timedOut})};
  child.on('error',()=>done({code:null,failed:true}));child.on('close',code=>done({code}));
 });
}

export function parseGoTest(result, expectedTests=[]) {
 if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено общее время компиляции и тестов.',output:result.output};
 if(result.failed||result.code===null||result.code===125||result.code===126||result.code===127)return {status:'Runner Unavailable',message:'Docker не смог запустить контейнер. Проверьте настройки Runner.',output:result.output};
 const lines=result.output.split('\n'), tests=new Map();let text='';let packageFailed=false;let packagePassed=false;
 for(const line of lines){
  try {const e=JSON.parse(line);if(typeof e.Output==='string')text+=e.Output;if(e.Test && ['pass','fail','skip'].includes(e.Action))tests.set(e.Test,e.Action);if(!e.Test && e.Action==='fail')packageFailed=true;if(!e.Test && e.Action==='pass')packagePassed=true}
  catch {if(line.trim())text+=line+'\n'}
 }
 const outcomes=[...tests].map(([name,status])=>({name,status}));
 if(result.truncated) text+='\n[Вывод обрезан по ограничению размера]';
 if(result.code===0 && !result.truncated && !packageFailed && packagePassed && expectedTests.every(t=>tests.get(t)==='pass') && outcomes.some(x=>x.status==='pass') && !outcomes.some(x=>x.status==='fail'))return {status:'Accepted',message:'Все выполненные тесты прошли.',tests:outcomes,output:text};
 if(/\[build failed\]|build failed|syntax error|undefined:|cannot use |cannot find package|no required module provides|expected (?:'|\w)/i.test(text))return {status:'Compilation Error',message:'Компиляция не прошла. Проверьте сообщение компилятора.',tests:outcomes,output:text};
 if(/panic:|fatal error:|signal: (?:killed|aborted)/i.test(text))return {status:'Runtime Error',message:'Программа завершилась с ошибкой во время выполнения.',tests:outcomes,output:text};
 if(result.code!==0 && outcomes.some(x=>x.status==='fail'))return {status:'Wrong Answer',message:'Один или несколько тестов не прошли.',tests:outcomes,output:text};
 return {status:'Internal Error',message:'Не удалось достоверно определить результат проверки.',tests:outcomes,output:text};
}

export function createDockerRunner({enabled=true,runCommand=command}={}) {
 let busy=false;
 // Pin all commands in one operation to the validated local endpoint. Docker context
 // selection is mutable; DOCKER_CONTEXT and DOCKER_HOST must not override this pin.
 const localEndpoint=value=>typeof value==='string'&&(/^(?:unix:\/\/\/)[^\s?#]+$/i.test(value)||/^npipe:\/\/\/\/\.\/pipe\/[a-z0-9_.-]+$/i.test(value));
 const pinnedEnv=()=>{const env={...process.env};const blocked=new Set(['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']);for(const key of Object.keys(env))if(blocked.has(key.toUpperCase()))delete env[key];return env};
 const docker=(endpoint,args,options={})=>runCommand('docker',['--host',endpoint,...args],{...options,env:pinnedEnv()});
 async function preflight(endpointOverride){
  if(!enabled)return {available:false,status:'Runner Unavailable',message:'Runner выключен. См. инструкцию по безопасной настройке Docker.'};
  let endpoint=endpointOverride;
  if(!endpoint){
   const override=process.env.DOCKER_HOST;
   if(override&&process.env.DOCKER_CONTEXT)return {available:false,status:'Runner Unavailable',message:'Одновременно заданы DOCKER_HOST и DOCKER_CONTEXT. Выберите одно локальное подключение.'};
   if(override)endpoint=override;
   else {
    const context=await runCommand('docker',['context','inspect','--format','{{(index .Endpoints "docker").Host}}'],{timeout:5000,maxOutput:2000});
    if(context.code!==0||context.timedOut||context.failed)return {available:false,status:'Runner Unavailable',message:'Docker CLI или контекст недоступен. Проверьте установку и запуск Docker Desktop.'};
    endpoint=context.output.trim();
   }
  }
  if(!localEndpoint(endpoint))return {available:false,status:'Runner Unavailable',message:'Docker endpoint не является локальным unix/npipe endpoint.'};
  const info=await docker(endpoint,['info','--format','{{.ServerVersion}}'],{timeout:5000,maxOutput:2000});
  if(info.code!==0||info.timedOut||info.failed)return {available:false,status:'Runner Unavailable',message:'Docker недоступен. Проверьте запуск Docker Desktop.'};
  const image=await docker(endpoint,['image','inspect',IMAGE],{timeout:5000,maxOutput:2000});
  if(image.code!==0||image.timedOut||image.failed)return {available:false,status:'Runner Unavailable',reason:'image_missing',canDownload:true,image:IMAGE,endpoint,message:`Образ ${IMAGE} отсутствует локально. Его можно загрузить из Docker Hub.`};
  return {available:true,status:'Ready',message:'Docker Runner включён. Проверка работает в контейнере без сети.',image:IMAGE,endpoint};
 }
 const publicStatus=({endpoint,...state})=>state;
 async function status(){return publicStatus(await preflight())}
 async function prepareImage(){
  if(busy)return {available:false,status:'Runner Unavailable',message:'Другая операция Runner уже выполняется.'};
  busy=true;
  try{
   const initial=await preflight();
   if(initial.available||!initial.canDownload)return publicStatus(initial);
   const pull=await docker(initial.endpoint,['pull',IMAGE],{timeout:600000,maxOutput:5000});
   if(pull.timedOut)return {available:false,status:'Runner Unavailable',message:'Время загрузки образа истекло. Проверьте интернет и повторите попытку.'};
   if(pull.failed||pull.code!==0)return {available:false,status:'Runner Unavailable',message:'Docker не смог загрузить образ. Проверьте интернет и Docker Desktop.',detail:pull.output?.slice(-2000)||''};
   return publicStatus(await preflight(initial.endpoint));
  }catch{return {available:false,status:'Runner Unavailable',message:'Не удалось загрузить образ.'}}
  finally{busy=false}
 }
 async function run({exercise,code,mode}) {
  if(!availableExercises.has(exercise))return {status:'Internal Error',message:'Тесты для задания не найдены.',output:''};
  if(!(exercise==='playground'?['program','format']:['open','full']).includes(mode)||typeof code!=='string'||Buffer.byteLength(code)>100000)return {status:'Internal Error',message:'Некорректный код или режим проверки.',output:''};
  if(busy)return {status:'Runner Unavailable',message:'Другая проверка уже выполняется.',output:''};
  busy=true;let dir;let name;let started=false;let endpoint;
  try {
   const ready=await preflight();if(!ready.available)return {...publicStatus(ready),output:''};endpoint=ready.endpoint;
   dir=await mkdtemp(join(tmpdir(),'academy-run-'));if(dir.includes(','))return {status:'Runner Unavailable',message:'Путь временного каталога содержит запятую и несовместим с Docker mount.',output:''};
   await chmod(dir,0o755);
   const playground=exercise==='playground';
   const files=[playground?'main.go':'solution.go','go.mod'];
   const writes=[writeFile(join(dir,files[0]),code,{mode:0o644}),writeFile(join(dir,'go.mod'),'module academy.local/solution\n\ngo 1.22\n',{mode:0o644})];
   if(!playground){
    const exerciseDir=new URL(`../content/exercises/${exercise}/`,import.meta.url);
    files.push('open_test.go');writes.push(writeFile(join(dir,'open_test.go'),await readFile(new URL('open_test.go',exerciseDir)),{mode:0o644}));
    if(mode==='full'){files.push('hidden_test.go');writes.push(writeFile(join(dir,'hidden_test.go'),await readFile(new URL('hidden_test.go',exerciseDir)),{mode:0o644}));}
   }
   await Promise.all(writes);
   await Promise.all(files.map(file=>chmod(join(dir,file),0o644)));
   name=`academy-${randomBytes(12).toString('hex')}`;
   const args=['run','--name',name,'--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=96','--memory=768m','--memory-swap=768m','--cpus=1','--user=65534:65534','--tmpfs','/tmp:rw,nosuid,nodev,size=512m','--mount',`type=bind,src=${dir},dst=/work,readonly`,'--workdir','/work','--env','HOME=/tmp','--env','GOCACHE=/tmp/gocache','--env','GOMODCACHE=/tmp/gomodcache','--env','GOPROXY=off','--env','GOSUMDB=off','--env','GOTOOLCHAIN=local','--env','CGO_ENABLED=0','--entrypoint',mode==='format'?'/usr/local/go/bin/gofmt':'/usr/local/go/bin/go',IMAGE,...(playground?(mode==='format'?['/work/main.go']:['run','.']):['test','-json','-count=1','-timeout=15s','.'])];
   started=true; const result=await docker(endpoint,args,{timeout:60000,maxOutput:MAX_OUTPUT});
   if(playground){
    if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время запуска.',output:result.output};
    if(result.failed||result.code===null||[125,126,127].includes(result.code))return {status:'Runner Unavailable',message:'Контейнер не запущен.',output:result.output};
    if(result.truncated)return {status:'Output Limit Exceeded',message:'Превышен лимит вывода.',output:result.output};
    if(result.code===0)return {status:mode==='format'?'Formatted':'Completed',message:mode==='format'?'Форматирование завершено.':'Программа завершена.',output:result.output};
    return {status:/syntax error|undefined:|cannot use |build failed|expected |declared and not used/i.test(result.output)?'Compilation Error':'Runtime Error',message:'Запуск завершился с ошибкой. Подробности ниже.',output:result.output};
   }
   return parseGoTest(result,mode==='full'?['TestSumPositiveExample','TestSumPositiveEdges','TestSumPositiveDoesNotModifyInput']:['TestSumPositiveExample']);
  } catch(error) { return {status:'Internal Error',message:'Не удалось подготовить проверку.',output:String(error.message||error).slice(0,1000)}; }
  finally {
   if(started && name) {try {await docker(endpoint,['rm','-f',name],{timeout:5000,maxOutput:1000})}catch{}}
   if(dir) {try{await rm(dir,{recursive:true,force:true,maxRetries:3})}catch{}}
   busy=false;
  }
 }
 return {status,run,prepareImage};
}
