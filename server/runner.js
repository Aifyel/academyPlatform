import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import {mkdtemp, writeFile, chmod, rm, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {loadExercise} from './exercise-registry.js';
import {validateGoProject,validProjectRunTarget} from '../shared/go-projects.js';
import {validateModuleProxy} from '../shared/go-module-proxy.js';
import {validRunnerStdin,validRunnerArgs} from '../shared/runner-input.js';
import {loadProjectAssignment,defaultAssignments} from './project-assignments.js';

// Only a fixed image may be downloaded after explicit local confirmation.
const IMAGE = 'golang:1.26';
const GO_MODULE_VERSION = '1.26';
const MAX_OUTPUT=100_000;
const defaultCatalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));

export function command(program,args,{timeout=5000,maxOutput=MAX_OUTPUT,env=process.env,input,signal}={}) {
 return new Promise(resolve=>{
  let output='',settled=false,timedOut=false,truncated=false,inputError=false,cancelled=false,childError=false;
  if(signal?.aborted)return resolve({code:null,output:'',cancelled:true});
  let child;
  try { child=spawn(program,args,{stdio:[input===undefined?'ignore':'pipe','pipe','pipe'],windowsHide:true,env}); }
  catch { return resolve({code:null,output:'Не удалось запустить Docker',failed:true}); }
  let timer,forceTimer,stopping=false;
  const destroyPipes=()=>{child.stdin?.destroy();child.stdout?.destroy();child.stderr?.destroy()};
  const stop=()=>{
   if(stopping)return;stopping=true;
   // A descendant can keep pipes open after the direct CLI has exited.
   if(child.exitCode!==null||child.signalCode!==null){destroyPipes();return}
   try{child.kill()}catch{childError=true}
   // Escalate locally, but wait for the CLI exit before allowing Runner cleanup.
   // This does not establish whether a Docker daemon stopped a container.
   forceTimer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)try{child.kill('SIGKILL')}catch{childError=true}},1000);
  };
  const cancel=()=>{cancelled=true;stop()};
  const done=result=>{if(settled)return;settled=true;clearTimeout(timer);clearTimeout(forceTimer);signal?.removeEventListener('abort',cancel);resolve({...result,output,truncated,timedOut,...(cancelled?{cancelled:true}:{}),...(inputError?{inputError:true}:{})})};
  child.on('error',()=>{
   childError=true;
   // Spawn failure has no child to wait for. A later kill error must not be
   // treated as proof that the already-started CLI has stopped.
   if(child.pid===undefined)done({code:null,failed:true});
  });
  child.once('exit',()=>{if(stopping)destroyPipes()});
  child.on('close',code=>done({code,...(childError?{failed:true}:{})}));
  const collect=value=>{if(output.length<maxOutput)output+=value.slice(0,maxOutput-output.length);if(output.length>=maxOutput)truncated=true};
  const stdoutDecoder=new StringDecoder('utf8'),stderrDecoder=new StringDecoder('utf8');
  child.stdout.on('data',chunk=>collect(stdoutDecoder.write(chunk)));child.stdout.on('end',()=>collect(stdoutDecoder.end()));
  child.stderr.on('data',chunk=>collect(stderrDecoder.write(chunk)));child.stderr.on('end',()=>collect(stderrDecoder.end()));
  if(input!==undefined){child.stdin.on('error',()=>{inputError=true});try{child.stdin.end(input,'utf8')}catch{inputError=true;try{child.stdin.destroy()}catch{}}}
  timer=setTimeout(()=>{timedOut=true;stop()},timeout);
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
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
 if(result.code===0 && !result.truncated && !packageFailed && packagePassed && expectedTests.length>0 && expectedTests.every(t=>tests.get(t)==='pass') && outcomes.some(x=>x.status==='pass') && !outcomes.some(x=>x.status==='fail'))return {status:'Accepted',message:'Все выполненные тесты прошли.',tests:outcomes,output:text};
 if(/panic:|fatal error:|signal: (?:killed|aborted)/i.test(text))return {status:'Runtime Error',message:'Программа завершилась с ошибкой во время выполнения.',tests:outcomes,output:text};
 if(result.code!==0 && outcomes.some(x=>x.status==='fail'))return {status:'Wrong Answer',message:'Один или несколько тестов не прошли.',tests:outcomes,output:text};
 if(/\[build failed\]|build failed|syntax error|undefined:|cannot use |cannot find package|no required module provides|\bexpected (?:'|\w)/i.test(text))return {status:'Compilation Error',message:'Компиляция не прошла. Проверьте сообщение компилятора.',tests:outcomes,output:text};
 return {status:'Internal Error',message:'Не удалось достоверно определить результат проверки.',tests:outcomes,output:text};
}

export function createDockerRunner({enabled=true,runCommand=command,catalog=defaultCatalog,exerciseRoot,projectAssignments=defaultAssignments,projectAssignmentRoot,journal}={}) {
 let busy=false,pending=null,closed=false,closing;
 // Pin all commands in one operation to the validated local endpoint. Docker context
 // selection is mutable; DOCKER_CONTEXT and DOCKER_HOST must not override this pin.
 const localEndpoint=value=>typeof value==='string'&&(/^(?:unix:\/\/\/)[^\s?#]+$/i.test(value)||/^npipe:\/\/\/\/\.\/pipe\/[a-z0-9_.-]+$/i.test(value));
 const pinnedEnv=()=>{const env={...process.env};const blocked=new Set(['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']);for(const key of Object.keys(env))if(blocked.has(key.toUpperCase()))delete env[key];return env};
 const docker=(endpoint,args,options={})=>runCommand('docker',['--host',endpoint,...args],{...options,env:pinnedEnv()});
 const pendingStatus=()=>({available:false,status:'Runner Unavailable',cleanupPending:true,message:'Не подтверждена очистка предыдущего запуска. Проверьте Docker Desktop и нажмите «Повторить очистку». Старый контейнер без меток может потребовать ручного удаления; переименованный до сохранения ID контейнер может остаться незамеченным. Новые запуски заблокированы.'});
 const journalError=()=>({available:false,status:'Runner Unavailable',cleanupPending:true,message:'Журнал Runner недоступен или повреждён. Новые запуски заблокированы; проверьте папку данных и Docker вручную.'});
 const lockError=()=>({available:false,status:'Runner Unavailable',message:'Runner занят другим экземпляром приложения или недоступна блокировка.'});
 function acquire(){if(closed)return false;try{return !journal||journal.acquire()}catch{return false}}
 function release(){if(journal)try{journal.release()}catch{}}
 function syncPending(){if(!journal)return pending;pending=journal.read();return pending}
 async function cleanup(){
  if(!pending)return true;
  try{journal?.assertCurrent(pending)}catch{return false}
  if(!pending.containerGone){
   let inspected;try{inspected=await docker(pending.endpoint,['inspect','--format','{{.Id}} {{index .Config.Labels "academy.component"}} {{index .Config.Labels "academy.session"}}',pending.containerId||pending.name],{timeout:5000,maxOutput:1000})}catch{}
   if(inspected?.code===0&&!inspected.failed&&!inspected.timedOut&&inspected.truncated)return false;
   if(inspected?.code===0&&!inspected.failed&&!inspected.timedOut&&!inspected.truncated){
    const match=/^([a-f0-9]{64}) go-runner (academy-(?:project-)?[0-9a-f]{24})$/.exec(String(inspected.output||'').trim());
    if(!match||match[2]!==pending.name||(pending.containerId&&pending.containerId!==match[1]))return false;
    try{
     journal?.assertCurrent(pending);
     if(!pending.containerId){journal?.bindContainer(pending.endpoint,pending.name,match[1]);pending.containerId=match[1]}
     journal?.assertCurrent(pending);
    }catch{return false}
    let removed;try{removed=await docker(pending.endpoint,['rm','-f',match[1]],{timeout:5000,maxOutput:1000})}catch{}
    if(removed?.code===0&&!removed.failed&&!removed.timedOut&&!removed.truncated)pending.containerGone=true;
    else {let listed;try{listed=await docker(pending.endpoint,['ps','-a','--no-trunc','--filter','id='+match[1],'--format','{{.ID}}'],{timeout:5000,maxOutput:1000})}catch{}
     if(listed?.code===0&&!listed.failed&&!listed.timedOut&&!listed.truncated&&!String(listed.output??'').trim())pending.containerGone=true;else return false;
    }
   }else{
    let listed;try{listed=await docker(pending.endpoint,pending.containerId?['ps','-a','--no-trunc','--filter','id='+pending.containerId,'--format','{{.ID}}']:['ps','-a','--filter','name=^/'+pending.name+'$','--format','{{.Names}}'],{timeout:5000,maxOutput:1000})}catch{}
    if(listed?.code===0&&!listed.failed&&!listed.timedOut&&!listed.truncated&&!String(listed.output??'').trim())pending.containerGone=true;else return false;
   }
  }
  if(pending.dir){try{journal?.assertCurrent(pending);journal?.validateWork();await rm(pending.dir,{recursive:true,force:true,maxRetries:3})}catch{return false}}
  if(journal){try{journal.clear(pending)}catch{return false}}
  pending=null;return true;
 }
 async function retryCleanup(){
  if(busy)return {available:false,status:'Runner Unavailable',cleanupPending:!!pending,message:'Другая операция Runner выполняется. Повторите позже.'};
  if(!acquire())return lockError();busy=true;
  try{try{syncPending()}catch{return journalError()}if(!await cleanup())return pendingStatus();return publicStatus(await preflight())}catch{return pending?pendingStatus():journalError()}finally{release();busy=false}
 }
 const cancelled=()=>({status:'Cancelled',message:'Запуск отменён; очистка контейнера не гарантирована. Проверьте Docker Desktop.',output:''});
 async function preflight(endpointOverride,signal){
  if(signal?.aborted)return {available:false,...cancelled()};
  if(!enabled)return {available:false,status:'Runner Unavailable',message:'Runner выключен. См. инструкцию по безопасной настройке Docker.'};
  let endpoint=endpointOverride;
  if(!endpoint){
   const override=process.env.DOCKER_HOST;
   if(override&&process.env.DOCKER_CONTEXT)return {available:false,status:'Runner Unavailable',message:'Одновременно заданы DOCKER_HOST и DOCKER_CONTEXT. Выберите одно локальное подключение.'};
   if(override)endpoint=override;
   else {
    const context=await runCommand('docker',['context','inspect','--format','{{(index .Endpoints "docker").Host}}'],{timeout:5000,maxOutput:2000,signal});
    if(signal?.aborted)return {available:false,...cancelled()};
    if(context.code!==0||context.timedOut||context.failed)return {available:false,status:'Runner Unavailable',message:'Docker CLI или контекст недоступен. Проверьте установку и запуск Docker Desktop.'};
    endpoint=context.output.trim();
   }
  }
  if(!localEndpoint(endpoint))return {available:false,status:'Runner Unavailable',message:'Docker endpoint не является локальным unix/npipe endpoint.'};
  const info=await docker(endpoint,['info','--format','{{.ServerVersion}}'],{timeout:5000,maxOutput:2000,signal});
  if(signal?.aborted)return {available:false,...cancelled()};
  if(info.code!==0||info.timedOut||info.failed)return {available:false,status:'Runner Unavailable',message:'Docker недоступен. Проверьте запуск Docker Desktop.'};
  const image=await docker(endpoint,['image','inspect',IMAGE],{timeout:5000,maxOutput:2000,signal});
  if(signal?.aborted)return {available:false,...cancelled()};
  if(image.timedOut||image.failed||image.code===null)return {available:false,status:'Runner Unavailable',message:'Не удалось проверить локальный Go-образ. Проверьте Docker Desktop и повторите проверку.'};
  if(image.code!==0)return {available:false,status:'Runner Unavailable',reason:'image_missing',canDownload:true,image:IMAGE,endpoint,message:`Не удалось найти образ ${IMAGE}. Если Docker работает, его можно загрузить из Docker Hub.`};
  return {available:true,status:'Ready',message:'Docker Runner включён. Проверка работает в контейнере без сети.',image:IMAGE,endpoint};
 }
 const publicStatus=({endpoint,...state})=>state;
 async function status(){try{if(pending||journal?.read())return pendingStatus()}catch{return journalError()}return publicStatus(await preflight())}
 async function prepareImage(){
  if(busy)return {available:false,status:'Runner Unavailable',message:'Другая операция Runner уже выполняется.'};
  if(!acquire())return lockError();busy=true;
  try{
   try{if(syncPending())return pendingStatus()}catch{return journalError()}
   const initial=await preflight();
   if(initial.available||!initial.canDownload)return publicStatus(initial);
   const pull=await docker(initial.endpoint,['pull',IMAGE],{timeout:600000,maxOutput:5000});
   if(pull.timedOut)return {available:false,status:'Runner Unavailable',message:'Время загрузки образа истекло. Проверьте интернет и повторите попытку.'};
   if(pull.failed||pull.code!==0)return {available:false,status:'Runner Unavailable',message:'Docker не смог загрузить образ. Проверьте интернет и Docker Desktop.',detail:pull.output?.slice(-2000)||''};
   return publicStatus(await preflight(initial.endpoint));
  }catch{return {available:false,status:'Runner Unavailable',message:'Не удалось загрузить образ.'}}
  finally{release();busy=false}
 }
 async function run({exercise,code,mode,stdin,args,signal}) {
  const playground=exercise==='playground';let spec;
  if(!playground){try{spec=loadExercise(exercise,catalog,exerciseRoot)}catch{return {status:'Internal Error',message:'Задание или его тесты недоступны либо имеют некорректную конфигурацию.',output:''}}}
  if((stdin!==undefined&&(!playground||mode!=='program'||!validRunnerStdin(stdin)))||(args!==undefined&&(!playground||mode!=='program'||!validRunnerArgs(args)))||!(exercise==='playground'?['program','format']:['open','full']).includes(mode)||typeof code!=='string'||Buffer.byteLength(code)>100000)return {status:'Internal Error',message:'Некорректный код или режим проверки.',output:''};
  if(busy)return {status:'Runner Unavailable',message:'Другая проверка уже выполняется.',output:''};
  if(!acquire())return {...lockError(),output:''};
  try{if(syncPending()){release();return {...pendingStatus(),output:''}}}catch{release();return {...journalError(),output:''}}
  busy=true;let dir;let name;let started=false;let endpoint;
  try {
   const ready=await preflight(undefined,signal);if(!ready.available)return {...publicStatus(ready),output:''};endpoint=ready.endpoint;
   name=`academy-${randomBytes(12).toString('hex')}`;
   if(journal){dir=journal.start(endpoint,name);await mkdir(dir,{mode:0o755})}else dir=await mkdtemp(join(tmpdir(),'academy-run-'));if(dir.includes(','))return {status:'Runner Unavailable',message:'Путь временного каталога содержит запятую и несовместим с Docker mount.',output:''};
   await chmod(dir,0o755);
   const files=[playground?'main.go':'solution.go','go.mod'];
   const writes=[writeFile(join(dir,files[0]),code,{mode:0o644}),writeFile(join(dir,'go.mod'),`module academy.local/solution\n\ngo ${GO_MODULE_VERSION}\n`,{mode:0o644})];
   if(!playground){
    files.push('open_test.go');writes.push(writeFile(join(dir,'open_test.go'),spec.open,{mode:0o644}));
    if(mode==='full'){files.push('hidden_test.go');writes.push(writeFile(join(dir,'hidden_test.go'),spec.hidden,{mode:0o644}));}
   }
   await Promise.all(writes);
   await Promise.all(files.map(file=>chmod(join(dir,file),0o644)));
   if(signal?.aborted)return cancelled();
   const dockerArgs=['run',...(stdin!==undefined?['--interactive']:[]),'--name',name,'--label','academy.component=go-runner','--label',`academy.session=${name}`,'--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=96','--memory=768m','--memory-swap=768m','--cpus=1','--user=65534:65534','--tmpfs','/tmp:rw,nosuid,nodev,exec,size=512m','--mount',`type=bind,src=${dir},dst=/work,readonly`,'--workdir','/work','--env','HOME=/tmp','--env','GOCACHE=/tmp/gocache','--env','GOMODCACHE=/tmp/gomodcache','--env','GOPROXY=off','--env','GOSUMDB=off','--env','GOTOOLCHAIN=local','--env','GOWORK=off','--env','CGO_ENABLED=0','--entrypoint',mode==='format'?'/usr/local/go/bin/gofmt':'/usr/local/go/bin/go',IMAGE,...(playground?(mode==='format'?['/work/main.go']:['run','.',...(args??[])]):['test','-json','-count=1','-timeout=15s','.'])];
   started=true; const result=await docker(endpoint,dockerArgs,{timeout:60000,maxOutput:MAX_OUTPUT,signal,...(stdin!==undefined?{input:stdin}:{})});
   if(signal?.aborted||result.cancelled)return cancelled();
   if(playground){
    if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время запуска.',output:result.output};
    if(result.failed||result.code===null||[125,126,127].includes(result.code))return {status:'Runner Unavailable',message:'Контейнер не запущен.',output:result.output};
    if(result.inputError)return {status:'Input Error',message:'Передача стандартного ввода прервалась; программа могла получить не все данные.',output:result.output};
    if(result.truncated)return {status:'Output Limit Exceeded',message:'Превышен лимит вывода.',output:result.output};
    if(result.code===0)return {status:mode==='format'?'Formatted':'Completed',message:mode==='format'?'Форматирование завершено.':'Программа завершена.',output:result.output};
    return {status:/syntax error|undefined:|cannot use |build failed|expected |declared and not used/i.test(result.output)?'Compilation Error':'Runtime Error',message:'Запуск завершился с ошибкой. Подробности ниже.',output:result.output};
   }
   return parseGoTest(result,mode==='full'?[...spec.openTests,...spec.hiddenTests]:spec.openTests);
  } catch(error) { return {status:'Internal Error',message:'Не удалось подготовить проверку.',output:String(error.message||error).slice(0,1000)}; }
  finally {
   if(dir||started){pending={endpoint,name,dir,containerGone:!started};if(!await cleanup()){release();busy=false;return {...pendingStatus(),output:''}}}
   release();busy=false;
  }
 }
 async function runProject({files,mode,assignment,stdin,runTarget,args,moduleProxy,signal}){
  let spec;if(mode==='assignment'){try{spec=loadProjectAssignment(assignment,projectAssignments,projectAssignmentRoot)}catch{return {status:'Internal Error',message:'Задание или его тесты недоступны.',output:''}}if(files?.some(f=>typeof f?.path==='string'&&f.path.toLowerCase().endsWith('_test.go')))return {status:'Internal Error',message:'При проверке задания пользовательские файлы _test.go не допускаются.',output:''}}
  if((stdin!==undefined&&(mode!=='run'||!validRunnerStdin(stdin)))||(runTarget!==undefined&&(mode!=='run'||!validProjectRunTarget(runTarget,files)))||(args!==undefined&&(mode!=='run'||!validRunnerArgs(args)))||(moduleProxy!==undefined&&validateModuleProxy(moduleProxy))||!['run','build','test','assignment'].includes(mode)||validateGoProject('Проект',files))return {status:'Internal Error',message:'Некорректные файлы или режим проекта.',output:''};
  if(busy)return {status:'Runner Unavailable',message:'Другая проверка уже выполняется.',output:''};
  if(!acquire())return {...lockError(),output:''};
  try{if(syncPending()){release();return {...pendingStatus(),output:''}}}catch{release();return {...journalError(),output:''}}
  busy=true;let dir,name,started=false,endpoint;
  try{
   const ready=await preflight(undefined,signal);if(!ready.available)return {...publicStatus(ready),output:''};endpoint=ready.endpoint;
   name=`academy-project-${randomBytes(12).toString('hex')}`;
   if(journal){dir=journal.start(endpoint,name);await mkdir(dir,{mode:0o755})}else dir=await mkdtemp(join(tmpdir(),'academy-project-'));if(dir.includes(','))return {status:'Runner Unavailable',message:'Временный путь содержит запятую и несовместим с Docker mount.',output:''};await chmod(dir,0o755);
   if(!files.some(f=>f.path==='go.mod')){await writeFile(join(dir,'go.mod'),`module academy.local/project\n\ngo ${GO_MODULE_VERSION}\n`,{mode:0o644,flag:'wx'});await chmod(join(dir,'go.mod'),0o644)}
   for(const f of files){const parts=f.path.split('/');let parent=dir;for(const part of parts.slice(0,-1)){parent=join(parent,part);await mkdir(parent,{recursive:true,mode:0o755});await chmod(parent,0o755)}const target=join(parent,parts.at(-1));await writeFile(target,f.content,{mode:0o644,flag:'wx'});await chmod(target,0o644)}
   if(moduleProxy){const proxyRoot=join(dir,'.academy-go-proxy');await mkdir(proxyRoot,{mode:0o755});await chmod(proxyRoot,0o755);for(const f of moduleProxy.files){const parts=f.path.split('/');let parent=proxyRoot;for(const part of parts.slice(0,-1)){parent=join(parent,part);await mkdir(parent,{recursive:true,mode:0o755});await chmod(parent,0o755)}const target=join(parent,parts.at(-1));await writeFile(target,Buffer.from(f.data,'base64'),{mode:0o644,flag:'wx'});await chmod(target,0o644)}}
   if(spec){const target=join(dir,'academy_check_test.go');await writeFile(target,spec.source,{mode:0o644,flag:'wx'});await chmod(target,0o644)}
   if(signal?.aborted)return cancelled();
   const dockerArgs=['run',...(stdin!==undefined?['--interactive']:[]),'--name',name,'--label','academy.component=go-runner','--label',`academy.session=${name}`,'--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=96','--memory=768m','--memory-swap=768m','--cpus=1','--user=65534:65534','--tmpfs','/tmp:rw,nosuid,nodev,exec,size=512m','--mount',`type=bind,src=${dir},dst=/work,readonly`,'--workdir','/work','--env','HOME=/tmp','--env','GOCACHE=/tmp/gocache','--env','GOMODCACHE=/tmp/gomodcache','--env',moduleProxy?'GOPROXY=file:///work/.academy-go-proxy':'GOPROXY=off','--env','GOSUMDB=off','--env','GOTOOLCHAIN=local','--env','GOWORK=off','--env','CGO_ENABLED=0','--entrypoint','/usr/local/go/bin/go',IMAGE,...(mode==='run'?['run',runTarget??'.',...(args??[])]:mode==='assignment'?['test','-json','-count=1','-timeout=15s','.']:mode==='build'?['build','-o','/dev/null','./...']:['test','-count=1','-timeout=15s','./...'])];
   started=true;const result=await docker(endpoint,dockerArgs,{timeout:60000,maxOutput:MAX_OUTPUT,signal,...(stdin!==undefined?{input:stdin}:{})});
   if(signal?.aborted||result.cancelled)return cancelled();
   if(spec)return parseGoTest(result,spec.tests);
   if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время выполнения проекта.',output:result.output};
   if(result.failed||result.code===null||[125,126,127].includes(result.code))return {status:'Runner Unavailable',message:'Контейнер не запущен.',output:result.output};
   if(result.inputError)return {status:'Input Error',message:'Передача стандартного ввода прервалась; программа могла получить не все данные.',output:result.output};
   if(result.truncated)return {status:'Output Limit Exceeded',message:'Вывод превышает ограничение.',output:result.output};
   if(result.code===0)return {status:'Completed',message:mode==='test'?'Команда go test завершилась успешно; наличие тестов не проверяется.':mode==='build'?'Сборка завершилась успешно; файлы сборки не сохраняются.':'Программа завершилась с кодом 0.',output:result.output};
   return {status:'Failed',message:'Команда завершилась с ошибкой. Подробности ниже.',output:result.output};
  }catch(error){return {status:'Internal Error',message:'Не удалось подготовить проект.',output:String(error.message||error).slice(0,1000)}}
  finally{if(dir||started){pending={endpoint,name,dir,containerGone:!started};if(!await cleanup()){release();busy=false;return {...pendingStatus(),output:''}}}release();busy=false}
 }
 async function close(){closed=true;if(!closing)closing=(async()=>{while(busy)await new Promise(r=>setTimeout(r,20));journal?.close()})();return closing}
 return {status,run,runProject,prepareImage,retryCleanup,close};
}
