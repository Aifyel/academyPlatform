import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import {mkdtemp, writeFile, chmod, rm, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadExercise} from './exercise-registry.js';
import {validateGoProject,validProjectRunTarget} from '../shared/go-projects.js';
import {validateModuleProxy} from '../shared/go-module-proxy.js';
import {validRunnerStdin,validRunnerArgs} from '../shared/runner-input.js';
import {loadProjectAssignment,defaultAssignments} from './project-assignments.js';

// Go code runs with the Go toolchain installed on the user's own machine
// (resolved from PATH or ACADEMY_GO_BINARY), not in a Docker container.
// The code being executed is the user's own code from the editor, but it
// runs without sandboxing: it shares the user's files and network.
const MAX_OUTPUT=100_000;
const RUN_TIMEOUT=60_000;
const BIN_NAME=process.platform==='win32'?'.academy-run-bin.exe':'.academy-run-bin';
const defaultCatalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));

export function command(program,args,{timeout=5000,maxOutput=MAX_OUTPUT,env=process.env,input,signal,cwd}={}) {
 return new Promise(resolve=>{
  let output='',settled=false,timedOut=false,truncated=false,inputError=false,cancelled=false,childError=false;
  if(signal?.aborted)return resolve({code:null,output:'',cancelled:true});
  let child;
  // On POSIX the child becomes a process-group leader so timeouts and
  // cancellation can stop descendants (e.g. the test binary started by
  // `go test`, or programs spawned by the user's own code) as well.
  try { child=spawn(program,args,{stdio:[input===undefined?'ignore':'pipe','pipe','pipe'],windowsHide:true,env,cwd,detached:process.platform!=='win32'}); }
  catch { return resolve({code:null,output:'Не удалось запустить локальную команду',failed:true}); }
  let timer,forceTimer,stopping=false;
  const destroyPipes=()=>{child.stdin?.destroy();child.stdout?.destroy();child.stderr?.destroy()};
  const killTree=how=>{
   if(child.pid===undefined){try{child.kill(how)}catch{childError=true}return}
   if(process.platform==='win32'){
    if(how==='SIGKILL'){try{const killer=spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});killer.unref()}catch{try{child.kill(how)}catch{childError=true}}}
    else try{child.kill(how)}catch{childError=true}
    return;
   }
   try{process.kill(-child.pid,how)}catch{try{child.kill(how)}catch{childError=true}}
  };
  const stop=()=>{
   if(stopping)return;stopping=true;
   if(child.exitCode!==null||child.signalCode!==null){destroyPipes();return}
   killTree('SIGTERM');
   forceTimer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)killTree('SIGKILL')},1000);
  };
  const cancel=()=>{cancelled=true;stop()};
  const done=result=>{if(settled)return;settled=true;clearTimeout(timer);clearTimeout(forceTimer);signal?.removeEventListener('abort',cancel);resolve({...result,output,truncated,timedOut,...(cancelled?{cancelled:true}:{}),...(inputError?{inputError:true}:{})})};
  child.on('error',()=>{
   childError=true;
   // Spawn failure has no child to wait for. A later kill error must not be
   // treated as proof that the already-started process has stopped.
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
 if(result.failed||result.code===null||result.code===125||result.code===126||result.code===127)return {status:'Runner Unavailable',message:'Локальный Go не смог запустить проверку. Проверьте доступность команды go и повторите попытку.',output:result.output};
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

export function createLocalGoRunner({enabled=true,runCommand=command,catalog=defaultCatalog,exerciseRoot,projectAssignments=defaultAssignments,projectAssignmentRoot,goBinary}={}) {
 let busy=false,closed=false,closing;
 let goInfoPromise=null;
 const cancelled=()=>({status:'Cancelled',message:'Запуск отменён.',output:''});
 const disabledStatus=()=>({available:false,status:'Runner Unavailable',message:'Runner выключен. См. инструкцию по настройке локального Go.'});
 const missingStatus=binary=>({available:false,status:'Runner Unavailable',reason:'go_missing',goPath:binary,message:`Локальный Go не найден: команда "${binary}" недоступна. Установите Go с https://go.dev/dl/ и убедитесь, что его каталог добавлен в PATH, затем нажмите «Проверить снова». Если Go установлен в нестандартное место, укажите путь к исполняемому файлу в переменной окружения ACADEMY_GO_BINARY.`});
 // A successful probe is cached for the runner's lifetime. A failed probe
 // is deliberately not cached: the UI's "check again" action must notice a
 // toolchain installed (or made reachable) after the server started.
 function resolveGo(){
  if(!goInfoPromise){
   goInfoPromise=(async()=>{
    const binary=goBinary||process.env.ACADEMY_GO_BINARY||'go';
    let probe=null;
    try{probe=await runCommand(binary,['version'],{timeout:5000,maxOutput:2000})}catch{probe=null}
    const match=probe&&probe.code===0?/go(\d+)\.(\d+)(?:\.(\d+))?/.exec(probe.output||''):null;
    if(!match){goInfoPromise=null;return {available:false,binary}}
    const gofmtPath=(binary.includes('/')||binary.includes('\\'))?join(dirname(binary),process.platform==='win32'?'gofmt.exe':'gofmt'):'gofmt';
    return {available:true,binary,gofmtPath,version:`${match[1]}.${match[2]}`,full:(probe.output||'').trim()};
   })();
  }
  return goInfoPromise;
 }
 async function status(){
  if(!enabled)return disabledStatus();
  const info=await resolveGo();
  if(!info.available)return missingStatus(info.binary);
  return {available:true,status:'Ready',message:`Найден локальный Go (${info.full}). Код заданий выполняется прямо на вашем компьютере, без Docker-контейнера.`,goVersion:info.version,goBinary:info.full,goPath:info.binary};
 }
 // Kept for API compatibility with the former Docker-image flow: there is
 // no image to download for a local toolchain, so this just reports status.
 async function prepareImage(){return status()}
 async function retryCleanup(){return status()}
 // Deterministic environment for toolchain invocations: no module downloads
 // (projects may opt into the staged file proxy instead), no toolchain
 // auto-download, no user go.env surprises, caches inside the work dir.
 const goEnv=(dir,extra={})=>({...process.env,HOME:dir,GOPATH:join(dir,'.gopath'),GOCACHE:join(dir,'.gocache'),GOMODCACHE:join(dir,'.gomodcache'),GOPROXY:'off',GOSUMDB:'off',GOTOOLCHAIN:'local',GOWORK:'off',GOENV:'off',CGO_ENABLED:'0',...extra});
 async function writeProjectFile(dir,relative,content){
  const parts=relative.split('/');let parent=dir;
  for(const part of parts.slice(0,-1)){parent=join(parent,part);await mkdir(parent,{recursive:true,mode:0o755});await chmod(parent,0o755)}
  const target=join(parent,parts.at(-1));
  await writeFile(target,content,{mode:0o644,flag:'wx'});await chmod(target,0o644);
  return target;
 }
 const unavailableRun=info=>({...missingStatus(info.binary),output:''});
 async function buildBinary(info,dir,target,signal){
  return runCommand(info.binary,['build','-o',join(dir,BIN_NAME),target],{cwd:dir,env:goEnv(dir),timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal});
 }
 function mapProgramResult(result,mode){
  if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время запуска.',output:result.output};
  if(result.failed||result.code===null||[125,126,127].includes(result.code))return {status:'Runner Unavailable',message:'Собранная программа не запущена.',output:result.output};
  if(result.inputError)return {status:'Input Error',message:'Передача стандартного ввода прервалась; программа могла получить не все данные.',output:result.output};
  if(result.truncated)return {status:'Output Limit Exceeded',message:'Превышен лимит вывода.',output:result.output};
  if(result.code===0)return {status:mode==='format'?'Formatted':'Completed',message:mode==='format'?'Форматирование завершено.':'Программа завершена.',output:result.output};
  return {status:/syntax error|undefined:|cannot use |build failed|expected |declared and not used/i.test(result.output)?'Compilation Error':'Runtime Error',message:'Запуск завершился с ошибкой. Подробности ниже.',output:result.output};
 }
 function mapBuildResult(result){
  if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время компиляции.',output:result.output};
  if(result.failed||result.code===null)return {status:'Runner Unavailable',message:'Локальная компиляция не запущена. Проверьте доступность команды go.',output:result.output};
  if(result.code!==0)return {status:'Compilation Error',message:'Компиляция не прошла. Проверьте сообщение компилятора.',output:result.output};
  return null;
 }
 async function run({exercise,code,mode,stdin,args,signal}) {
  const playground=exercise==='playground';let spec;
  if(!playground){try{spec=loadExercise(exercise,catalog,exerciseRoot)}catch{return {status:'Internal Error',message:'Задание или его тесты недоступны либо имеют некорректную конфигурацию.',output:''}}}
  if((stdin!==undefined&&(!playground||mode!=='program'||!validRunnerStdin(stdin)))||(args!==undefined&&(!playground||mode!=='program'||!validRunnerArgs(args)))||!(exercise==='playground'?['program','format']:['open','full']).includes(mode)||typeof code!=='string'||Buffer.byteLength(code)>100000)return {status:'Internal Error',message:'Некорректный код или режим проверки.',output:''};
  if(busy)return {status:'Runner Unavailable',message:'Другая проверка уже выполняется.',output:''};
  if(signal?.aborted)return cancelled();
  if(!enabled)return {...disabledStatus(),output:''};
  busy=true;let dir;
  try {
   const info=await resolveGo();
   if(!info.available)return unavailableRun(info);
   if(signal?.aborted)return cancelled();
   dir=await mkdtemp(join(tmpdir(),'academy-run-'));
   await chmod(dir,0o755);
   await writeFile(join(dir,playground?'main.go':'solution.go'),code,{mode:0o644});
   await writeFile(join(dir,'go.mod'),`module academy.local/solution\n\ngo ${info.version}\n`,{mode:0o644});
   if(!playground){
    await writeFile(join(dir,'open_test.go'),spec.open,{mode:0o644});
    if(mode==='full')await writeFile(join(dir,'hidden_test.go'),spec.hidden,{mode:0o644});
   }
   if(signal?.aborted)return cancelled();
   const env=goEnv(dir);
   if(playground&&mode==='format'){
    const result=await runCommand(info.gofmtPath,[join(dir,'main.go')],{cwd:dir,env,timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal});
    if(signal?.aborted||result.cancelled)return cancelled();
    if(result.failed||result.code===null)return {status:'Runner Unavailable',message:'Команда gofmt не запущена. Проверьте установку Go.',output:result.output};
    return mapProgramResult(result,'format');
   }
   if(playground){
    const built=await buildBinary(info,dir,'.',signal);
    if(signal?.aborted||built.cancelled)return cancelled();
    const buildFailure=mapBuildResult(built);
    if(buildFailure)return buildFailure;
    const result=await runCommand(join(dir,BIN_NAME),args??[],{cwd:dir,env,timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal,...(stdin!==undefined?{input:stdin}:{})});
    if(signal?.aborted||result.cancelled)return cancelled();
    return mapProgramResult(result,'program');
   }
   const result=await runCommand(info.binary,['test','-json','-count=1','-timeout=15s','.'],{cwd:dir,env,timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal});
   if(signal?.aborted||result.cancelled)return cancelled();
   return parseGoTest(result,mode==='full'?[...spec.openTests,...spec.hiddenTests]:spec.openTests);
  } catch(error) { return {status:'Internal Error',message:'Не удалось подготовить проверку.',output:String(error.message||error).slice(0,1000)}; }
  finally {
   if(dir)await rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
   busy=false;
  }
 }
 async function runProject({files,mode,assignment,stdin,runTarget,args,moduleProxy,signal}){
  let spec;if(mode==='assignment'){try{spec=loadProjectAssignment(assignment,projectAssignments,projectAssignmentRoot)}catch{return {status:'Internal Error',message:'Задание или его тесты недоступны.',output:''}}if(files?.some(f=>typeof f?.path==='string'&&f.path.toLowerCase().endsWith('_test.go')))return {status:'Internal Error',message:'При проверке задания пользовательские файлы _test.go не допускаются.',output:''}}
  if((stdin!==undefined&&(mode!=='run'||!validRunnerStdin(stdin)))||(runTarget!==undefined&&(mode!=='run'||!validProjectRunTarget(runTarget,files)))||(args!==undefined&&(mode!=='run'||!validRunnerArgs(args)))||(moduleProxy!==undefined&&validateModuleProxy(moduleProxy))||!['run','build','test','assignment'].includes(mode)||validateGoProject('Проект',files))return {status:'Internal Error',message:'Некорректные файлы или режим проекта.',output:''};
  if(busy)return {status:'Runner Unavailable',message:'Другая проверка уже выполняется.',output:''};
  if(signal?.aborted)return cancelled();
  if(!enabled)return {...disabledStatus(),output:''};
  busy=true;let dir;
  try{
   const info=await resolveGo();
   if(!info.available)return unavailableRun(info);
   if(signal?.aborted)return cancelled();
   dir=await mkdtemp(join(tmpdir(),'academy-project-'));await chmod(dir,0o755);
   if(!files.some(f=>f.path==='go.mod'))await writeProjectFile(dir,'go.mod',`module academy.local/project\n\ngo ${info.version}\n`);
   for(const f of files)await writeProjectFile(dir,f.path,f.content);
   let proxyRoot=null;
   if(moduleProxy){proxyRoot=join(dir,'.academy-go-proxy');await mkdir(proxyRoot,{mode:0o755});await chmod(proxyRoot,0o755);for(const f of moduleProxy.files)await writeProjectFile(proxyRoot,f.path,Buffer.from(f.data,'base64'))}
   if(spec)await writeProjectFile(dir,'academy_check_test.go',spec.source);
   if(signal?.aborted)return cancelled();
   const env=goEnv(dir,moduleProxy?{GOPROXY:pathToFileURL(proxyRoot).href}:{'GOPROXY':'off'});
   if(mode==='run'){
    const built=await buildBinary(info,dir,runTarget??'.',signal);
    if(signal?.aborted||built.cancelled)return cancelled();
    const buildFailure=mapBuildResult(built);
    if(buildFailure)return buildFailure;
    const result=await runCommand(join(dir,BIN_NAME),args??[],{cwd:dir,env,timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal,...(stdin!==undefined?{input:stdin}:{})});
    if(signal?.aborted||result.cancelled)return cancelled();
    return mapProgramResult(result,'run');
   }
   if(mode==='build'){
    const result=await runCommand(info.binary,['build','./...'],{cwd:dir,env,timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal});
    if(signal?.aborted||result.cancelled)return cancelled();
    if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время сборки.',output:result.output};
    if(result.failed||result.code===null)return {status:'Runner Unavailable',message:'Локальная сборка не запущена. Проверьте доступность команды go.',output:result.output};
    if(result.truncated)return {status:'Output Limit Exceeded',message:'Вывод превышает ограничение.',output:result.output};
    if(result.code===0)return {status:'Completed',message:'Сборка завершилась успешно; файлы сборки не сохраняются.',output:result.output};
    return {status:'Failed',message:'Команда завершилась с ошибкой. Подробности ниже.',output:result.output};
   }
   const testArgs=mode==='assignment'?['test','-json','-count=1','-timeout=15s','.']:['test','-count=1','-timeout=15s','./...'];
   const result=await runCommand(info.binary,testArgs,{cwd:dir,env,timeout:RUN_TIMEOUT,maxOutput:MAX_OUTPUT,signal});
   if(signal?.aborted||result.cancelled)return cancelled();
   if(spec)return parseGoTest(result,spec.tests);
   if(result.timedOut)return {status:'Time Limit Exceeded',message:'Превышено время выполнения проекта.',output:result.output};
   if(result.failed||result.code===null||[125,126,127].includes(result.code))return {status:'Runner Unavailable',message:'Локальная команда не запущена.',output:result.output};
   if(result.truncated)return {status:'Output Limit Exceeded',message:'Вывод превышает ограничение.',output:result.output};
   if(result.code===0)return {status:'Completed',message:'Команда go test завершилась успешно; наличие тестов не проверяется.',output:result.output};
   return {status:'Failed',message:'Команда завершилась с ошибкой. Подробности ниже.',output:result.output};
  }catch(error){return {status:'Internal Error',message:'Не удалось подготовить проект.',output:String(error.message||error).slice(0,1000)}}
  finally{if(dir)await rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});busy=false}
 }
 async function close(){closed=true;if(!closing)closing=(async()=>{while(busy)await new Promise(r=>setTimeout(r,20))})();return closing}
 return {status,run,runProject,prepareImage,retryCleanup,close};
}
