import {mockRunner,withOwnedInspect} from './fixtures/mock-runner-docker.js';
const createDockerRunner=mockRunner(realCreateDockerRunner);
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {createDockerRunner as realCreateDockerRunner,parseGoTest} from '../server/runner.js';
const mockDocker=fn=>async(cmd,args,options)=>{
 if(args[0]==='--host'){
  assert.match(args[1],/^(unix|npipe):\/\//);assert.equal(options.env.DOCKER_HOST,undefined);assert.equal(options.env.DOCKER_CONTEXT,undefined);
  return fn(cmd,args.slice(2),options);
 }
 return fn(cmd,args,options);
};
const pass=[{Action:'run',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveEdges'},{Action:'pass',Test:'TestSumPositiveDoesNotModifyInput'},{Action:'pass',Package:'academy.local/solution'}].map(JSON.stringify).join('\n');
test('runner does not invoke docker when explicitly disabled',async()=>{let calls=0;const r=createDockerRunner({enabled:false,runCommand:async()=>{calls++;return {code:0}}});assert.equal((await r.status()).available,false);assert.equal((await r.run({exercise:'sum-positive',code:'test',mode:'full'})).status,'Runner Unavailable');assert.equal(calls,0)});
test('runner isolates configuration, stages open and hidden tests and cleans up',async()=>{
 let workdir; const calls=[]; const exec=async(cmd,args)=>{calls.push(args);
  if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};
  if(args[0]==='run'){
   const mount=args.find(s=>s.startsWith('type=bind,'));workdir=mount.match(/src=(.*),dst=\/work,readonly/)[1];
   assert.match(await readFile(workdir+'/solution.go','utf8'),/SumPositive/);
   assert.match(await readFile(workdir+'/go.mod','utf8'),/\bgo 1\.26\b/);
   assert.match(await readFile(workdir+'/hidden_test.go','utf8'),/TestSumPositiveEdges/);
   assert.ok(args.includes('--network=none'));assert.ok(args.includes('--read-only'));assert.ok(args.includes('--cap-drop=ALL'));assert.ok(args.includes('--pids-limit=96'));assert.ok(args.includes('--memory=768m'));assert.ok(args.includes('--pull=never'));assert.ok(args.includes('GOPROXY=off'));assert.ok(!args.includes('--privileged'));assert.ok(args.includes('/tmp:rw,nosuid,nodev,exec,size=512m'));
   return {code:0,output:pass};
  }
  return {code:0,output:''};
 };
 const r=createDockerRunner({enabled:true,runCommand:mockDocker(exec)});const res=await r.run({exercise:'sum-positive',code:'package solution\nfunc SumPositive([]int) int{return 0}',mode:'full'});
 assert.equal(res.status,'Accepted');assert.equal(res.tests[0].name,'TestSumPositiveExample');assert.ok(calls.some(x=>x[0]==='rm'&&x[1]==='-f'));await assert.rejects(access(workdir));
});
test('open mode omits hidden tests, and docker errors are not accepted',async()=>{let checked=false;const exec=async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='run'){const dir=args.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];await assert.rejects(access(dir+'/hidden_test.go'));checked=true;return {code:125,output:'daemon error'}}return {code:0,output:''}};const r=createDockerRunner({enabled:true,runCommand:mockDocker(exec)});assert.equal((await r.run({exercise:'sum-positive',code:'x',mode:'open'})).status,'Runner Unavailable');assert.ok(checked)});
test('Go output classification avoids false acceptance',()=>{
 assert.equal(parseGoTest({code:0,output:pass},['TestSumPositiveExample']).status,'Accepted');
 assert.equal(parseGoTest({code:0,output:''}).status,'Internal Error');
 assert.equal(parseGoTest({code:0,output:pass},[]).status,'Internal Error');
 assert.equal(parseGoTest({code:0,output:pass},['MissingTest']).status,'Internal Error');
 assert.equal(parseGoTest({code:0,output:pass,truncated:true}).status,'Internal Error');
 assert.equal(parseGoTest({code:1,output:JSON.stringify({Action:'output',Output:'undefined: missing\n'})}).status,'Compilation Error');
 assert.equal(parseGoTest({code:1,output:[{Action:'output',Output:'bad result\n'},{Action:'fail',Test:'TestX'}].map(JSON.stringify).join('\n')}).status,'Wrong Answer');
 assert.equal(parseGoTest({code:1,output:'panic: failed'}).status,'Runtime Error');
 assert.equal(parseGoTest({code:1,output:[{Action:'output',Output:'unexpected created task: wrong result\\n'},{Action:'fail',Test:'TestX'}].map(JSON.stringify).join('\n')}).status,'Wrong Answer');
 assert.equal(parseGoTest({code:1,output:[{Action:'output',Output:'undefined: user message\\n'},{Action:'fail',Test:'TestX'}].map(JSON.stringify).join('\n')}).status,'Wrong Answer');
 assert.equal(parseGoTest({code:null,output:'',timedOut:true}).status,'Time Limit Exceeded');
});
test('unavailable daemon and unknown exercise fail closed',async()=>{const r=createDockerRunner({enabled:true,runCommand:async()=>({code:1,output:''})});assert.equal((await r.status()).available,false);assert.equal((await r.run({exercise:'other',code:'x',mode:'full'})).status,'Internal Error')});
test('Go Playground stages standalone code and uses isolated go run and gofmt',async()=>{
 const commands=[];const fake=async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='run'){commands.push(args);const dir=args.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];assert.equal(await readFile(dir+'/main.go','utf8'),'package main');await assert.rejects(access(dir+'/open_test.go'));return {code:0,output:args.includes('/usr/local/go/bin/gofmt')?'package main\n':'hello\n'}}return {code:0,output:''}};
 const runner=createDockerRunner({runCommand:mockDocker(fake)});assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'program'})).output,'hello\n');assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'format'})).status,'Formatted');assert.ok(commands[0].includes('--network=none'));assert.ok(commands[0].includes('GOPROXY=off'));assert.ok(commands[1].includes('/usr/local/go/bin/gofmt'));
});

test('remote Docker context is refused before running any code',async()=>{const calls=[];const r=createDockerRunner({enabled:true,runCommand:async(cmd,args)=>{calls.push(args);return {code:0,output:'tcp://192.0.2.1:2375'}}});const status=await r.status();assert.equal(status.available,false);assert.match(status.message,/локальным/);assert.equal(calls.length,1)});
test('missing image requires explicit preparation and fixed image only',async()=>{
 const calls=[];let installed=false;const exec=async(cmd,args)=>{calls.push(args);if(args[0]==='context')return {code:0,output:'npipe:////./pipe/docker_engine'};if(args[0]==='image')return {code:installed?0:1,output:''};if(args[0]==='pull'){assert.deepEqual(args,['pull','golang:1.26']);installed=true;return {code:0,output:'done'}}return {code:0,output:''}};
 const r=createDockerRunner({runCommand:mockDocker(exec)});assert.equal((await r.status()).canDownload,true);assert.equal(calls.some(c=>c[0]==='pull'),false);assert.equal((await r.prepareImage()).available,true);assert.equal(calls.filter(c=>c[0]==='pull').length,1);
});
test('image preparation refuses remote Docker and reports pull errors',async()=>{
 let pulled=false;const remote=createDockerRunner({runCommand:async(cmd,args)=>{if(args[0]==='pull')pulled=true;return {code:0,output:'tcp://192.0.2.1:2375'}}});assert.equal((await remote.prepareImage()).available,false);assert.equal(pulled,false);
 const failure=createDockerRunner({runCommand:mockDocker(async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='image')return {code:1,output:''};if(args[0]==='pull')return {code:1,output:'connection failed'};return {code:0,output:''}})});const res=await failure.prepareImage();assert.equal(res.available,false);assert.match(res.detail,/connection failed/);
});
test('validated endpoint remains pinned for status, run, cleanup and pull when context changes',async()=>{
 const priorHost=process.env.DOCKER_HOST,priorContext=process.env.DOCKER_CONTEXT;delete process.env.DOCKER_HOST;delete process.env.DOCKER_CONTEXT;
 try{
  const calls=[];let installed=false;const runner=createDockerRunner({runCommand:async(cmd,args,options)=>{
   if(args[0]==='context'){process.env.DOCKER_CONTEXT='changed-to-remote';process.env.DOCKER_HOST='tcp://192.0.2.1:2375';return {code:0,output:'npipe:////./pipe/docker_engine'}}
   calls.push(args);assert.equal(args[0],'--host');assert.equal(args[1],'npipe:////./pipe/docker_engine');assert.equal(options.env.DOCKER_CONTEXT,undefined);assert.equal(options.env.DOCKER_HOST,undefined);
   if(args[2]==='image')return {code:installed?0:1,output:''};if(args[2]==='pull'){installed=true;return {code:0,output:''}}return {code:0,output:args[2]==='run'?pass:''};
  }});
  assert.equal((await runner.prepareImage()).available,true);assert.deepEqual(calls.map(c=>c[2]),['info','image','pull','info','image']);
  delete process.env.DOCKER_HOST;delete process.env.DOCKER_CONTEXT;calls.length=0;
  assert.equal((await runner.run({exercise:'sum-positive',code:'package solution',mode:'full'})).status,'Accepted');assert.deepEqual(calls.map(c=>c[2]),['info','image','run','rm']);
 }finally{if(priorHost===undefined)delete process.env.DOCKER_HOST;else process.env.DOCKER_HOST=priorHost;if(priorContext===undefined)delete process.env.DOCKER_CONTEXT;else process.env.DOCKER_CONTEXT=priorContext}
});
test('rejects remote npipe and conflicting environment without contacting Docker',async()=>{
 const priorHost=process.env.DOCKER_HOST,priorContext=process.env.DOCKER_CONTEXT;let calls=0;
 try{process.env.DOCKER_HOST='npipe:////remote/pipe/docker_engine';delete process.env.DOCKER_CONTEXT;const r=createDockerRunner({runCommand:async()=>{calls++;return {code:0,output:''}}});assert.equal((await r.status()).available,false);assert.equal(calls,0);
 process.env.DOCKER_HOST='unix:///var/run/docker.sock';process.env.DOCKER_CONTEXT='remote';assert.equal((await r.status()).available,false);assert.equal(calls,0);
 }finally{if(priorHost===undefined)delete process.env.DOCKER_HOST;else process.env.DOCKER_HOST=priorHost;if(priorContext===undefined)delete process.env.DOCKER_CONTEXT;else process.env.DOCKER_CONTEXT=priorContext}
});
test('multifile project stages nested files and runs isolated go test with cleanup',async()=>{let dir;const fake=async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='run'){dir=args.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];assert.equal(await readFile(dir+'/internal/task/task_test.go','utf8'),'package task');assert.match(await readFile(dir+'/go.mod','utf8'),/academy.local\/project\n\ngo 1\.26\b/);assert.ok(args.includes('--network=none'));assert.ok(args.includes('--read-only'));assert.ok(args.includes('GOPROXY=off'));assert.deepEqual(args.slice(-3),['-count=1','-timeout=15s','./...']);return {code:0,output:'? no test files'}}return {code:0,output:''}};const r=createDockerRunner({runCommand:mockDocker(fake)});const result=await r.runProject({files:[{path:'main.go',content:'package main'},{path:'internal/task/task_test.go',content:'package task'}],mode:'test'});assert.equal(result.status,'Completed');assert.match(result.message,/наличие тестов не проверяется/);await assert.rejects(access(dir));assert.equal((await r.runProject({files:[{path:'../x.go',content:''}],mode:'run'})).status,'Internal Error')});
