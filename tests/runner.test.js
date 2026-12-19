import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {createDockerRunner,parseGoTest} from '../server/runner.js';
const pass=[{Action:'run',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveEdges'},{Action:'pass',Test:'TestSumPositiveDoesNotModifyInput'},{Action:'pass',Package:'academy.local/solution'}].map(JSON.stringify).join('\n');
test('runner does not invoke docker when explicitly disabled',async()=>{let calls=0;const r=createDockerRunner({enabled:false,runCommand:async()=>{calls++;return {code:0}}});assert.equal((await r.status()).available,false);assert.equal((await r.run({exercise:'sum-positive',code:'test',mode:'full'})).status,'Runner Unavailable');assert.equal(calls,0)});
test('runner isolates configuration, stages open and hidden tests and cleans up',async()=>{
 let workdir; const calls=[]; const exec=async(cmd,args)=>{calls.push(args);
  if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};
  if(args[0]==='run'){
   const mount=args.find(s=>s.startsWith('type=bind,'));workdir=mount.match(/src=(.*),dst=\/work,readonly/)[1];
   assert.match(await readFile(workdir+'/solution.go','utf8'),/SumPositive/);
   assert.match(await readFile(workdir+'/hidden_test.go','utf8'),/TestSumPositiveEdges/);
   assert.ok(args.includes('--network=none'));assert.ok(args.includes('--read-only'));assert.ok(args.includes('--cap-drop=ALL'));assert.ok(args.includes('--pids-limit=96'));assert.ok(args.includes('--memory=768m'));assert.ok(args.includes('--pull=never'));assert.ok(args.includes('GOPROXY=off'));assert.ok(!args.includes('--privileged'));
   return {code:0,output:pass};
  }
  return {code:0,output:''};
 };
 const r=createDockerRunner({enabled:true,runCommand:exec});const res=await r.run({exercise:'sum-positive',code:'package solution\nfunc SumPositive([]int) int{return 0}',mode:'full'});
 assert.equal(res.status,'Accepted');assert.equal(res.tests[0].name,'TestSumPositiveExample');assert.ok(calls.some(x=>x[0]==='rm'&&x[1]==='-f'));await assert.rejects(access(workdir));
});
test('open mode omits hidden tests, and docker errors are not accepted',async()=>{let checked=false;const exec=async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='run'){const dir=args.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];await assert.rejects(access(dir+'/hidden_test.go'));checked=true;return {code:125,output:'daemon error'}}return {code:0,output:''}};const r=createDockerRunner({enabled:true,runCommand:exec});assert.equal((await r.run({exercise:'sum-positive',code:'x',mode:'open'})).status,'Runner Unavailable');assert.ok(checked)});
test('Go output classification avoids false acceptance',()=>{
 assert.equal(parseGoTest({code:0,output:pass}).status,'Accepted');
 assert.equal(parseGoTest({code:0,output:''}).status,'Internal Error');
 assert.equal(parseGoTest({code:0,output:pass},['MissingTest']).status,'Internal Error');
 assert.equal(parseGoTest({code:0,output:pass,truncated:true}).status,'Internal Error');
 assert.equal(parseGoTest({code:1,output:JSON.stringify({Action:'output',Output:'undefined: missing\n'})}).status,'Compilation Error');
 assert.equal(parseGoTest({code:1,output:[{Action:'output',Output:'bad result\n'},{Action:'fail',Test:'TestX'}].map(JSON.stringify).join('\n')}).status,'Wrong Answer');
 assert.equal(parseGoTest({code:1,output:'panic: failed'}).status,'Runtime Error');
 assert.equal(parseGoTest({code:null,output:'',timedOut:true}).status,'Time Limit Exceeded');
});
test('unavailable daemon and unknown exercise fail closed',async()=>{const r=createDockerRunner({enabled:true,runCommand:async()=>({code:1,output:''})});assert.equal((await r.status()).available,false);assert.equal((await r.run({exercise:'other',code:'x',mode:'full'})).status,'Internal Error')});
test('Go Playground stages standalone code and uses isolated go run and gofmt',async()=>{
 const commands=[];const fake=async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='run'){commands.push(args);const dir=args.find(x=>x.startsWith('type=bind,')).match(/src=(.*),dst=\/work,readonly/)[1];assert.equal(await readFile(dir+'/main.go','utf8'),'package main');await assert.rejects(access(dir+'/open_test.go'));return {code:0,output:args.includes('/usr/local/go/bin/gofmt')?'package main\n':'hello\n'}}return {code:0,output:''}};
 const runner=createDockerRunner({runCommand:fake});assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'program'})).output,'hello\n');assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'format'})).status,'Formatted');assert.ok(commands[0].includes('--network=none'));assert.ok(commands[0].includes('GOPROXY=off'));assert.ok(commands[1].includes('/usr/local/go/bin/gofmt'));
});

test('remote Docker context is refused before running any code',async()=>{const calls=[];const r=createDockerRunner({enabled:true,runCommand:async(cmd,args)=>{calls.push(args);return {code:0,output:'tcp://192.0.2.1:2375'}}});const status=await r.status();assert.equal(status.available,false);assert.match(status.message,/локальным/);assert.equal(calls.length,1)});
test('missing image requires explicit preparation and fixed image only',async()=>{
 const calls=[];let installed=false;const exec=async(cmd,args)=>{calls.push(args);if(args[0]==='context')return {code:0,output:'npipe:////./pipe/docker_engine'};if(args[0]==='image')return {code:installed?0:1,output:''};if(args[0]==='pull'){assert.deepEqual(args,['pull','golang:1.26']);installed=true;return {code:0,output:'done'}}return {code:0,output:''}};
 const r=createDockerRunner({runCommand:exec});assert.equal((await r.status()).canDownload,true);assert.equal(calls.some(c=>c[0]==='pull'),false);assert.equal((await r.prepareImage()).available,true);assert.equal(calls.filter(c=>c[0]==='pull').length,1);
});
test('image preparation refuses remote Docker and reports pull errors',async()=>{
 let pulled=false;const remote=createDockerRunner({runCommand:async(cmd,args)=>{if(args[0]==='pull')pulled=true;return {code:0,output:'tcp://192.0.2.1:2375'}}});assert.equal((await remote.prepareImage()).available,false);assert.equal(pulled,false);
 const failure=createDockerRunner({runCommand:async(cmd,args)=>{if(args[0]==='context')return {code:0,output:'unix:///var/run/docker.sock'};if(args[0]==='image')return {code:1,output:''};if(args[0]==='pull')return {code:1,output:'connection failed'};return {code:0,output:''}}});const res=await failure.prepareImage();assert.equal(res.available,false);assert.match(res.detail,/connection failed/);
});
