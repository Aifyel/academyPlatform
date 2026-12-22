import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {createLocalGoRunner,parseGoTest} from '../server/runner.js';
import {withLocalGo} from './fixtures/mock-runner-local.js';

const pass=[{Action:'run',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveExample'},{Action:'pass',Test:'TestSumPositiveEdges'},{Action:'pass',Test:'TestSumPositiveDoesNotModifyInput'},{Action:'pass',Package:'academy.local/solution'}].map(JSON.stringify).join('\n');
const isGo=(cmd,args,sub)=>cmd==='go'&&args[0]===sub;

test('runner does not invoke Go when explicitly disabled',async()=>{let calls=0;const r=createLocalGoRunner({enabled:false,runCommand:async()=>{calls++;return {code:0}}});assert.equal((await r.status()).available,false);assert.equal((await r.run({exercise:'sum-positive',code:'test',mode:'full'})).status,'Runner Unavailable');assert.equal((await r.runProject({files:[{path:'main.go',content:'package main'}],mode:'run'})).status,'Runner Unavailable');assert.equal(calls,0)});

test('runner stages open and hidden tests with a locked-down toolchain env and cleans up',async()=>{
 let workdir;const calls=[];
 const fake=withLocalGo(async(cmd,args,options)=>{calls.push({cmd,args,options});
  if(isGo(cmd,args,'test')){
   workdir=options.cwd;
   assert.match(await readFile(workdir+'/solution.go','utf8'),/SumPositive/);
   assert.match(await readFile(workdir+'/go.mod','utf8'),/\bgo 1\.26\b/);
   assert.match(await readFile(workdir+'/hidden_test.go','utf8'),/TestSumPositiveEdges/);
   assert.deepEqual(args,['test','-json','-count=1','-timeout=15s','.']);
   assert.equal(options.env.GOPROXY,'off');assert.equal(options.env.GOSUMDB,'off');
   assert.equal(options.env.GOTOOLCHAIN,'local');assert.equal(options.env.GOWORK,'off');
   assert.equal(options.env.GOENV,'off');assert.equal(options.env.CGO_ENABLED,'0');
   assert.ok(options.env.GOCACHE.startsWith(workdir));
   return {code:0,output:pass};
  }
  return {code:0,output:''};
 });
 const r=createLocalGoRunner({enabled:true,runCommand:fake});
 const res=await r.run({exercise:'sum-positive',code:'package solution\nfunc SumPositive([]int) int{return 0}',mode:'full'});
 assert.equal(res.status,'Accepted');assert.equal(res.tests[0].name,'TestSumPositiveExample');
 assert.equal(calls.filter(c=>isGo(c.cmd,c.args,'test')).length,1);
 await assert.rejects(access(workdir));
});

test('open mode omits hidden tests, and toolchain errors are not accepted',async()=>{
 let checked=false,writtenDir;
 const fake=withLocalGo(async(cmd,args,options)=>{
  if(isGo(cmd,args,'test')){writtenDir=options.cwd;await assert.rejects(access(writtenDir+'/hidden_test.go'));checked=true;return {code:125,output:'toolchain error'}}
  return {code:0,output:''};
 });
 const r=createLocalGoRunner({enabled:true,runCommand:fake});
 assert.equal((await r.run({exercise:'sum-positive',code:'x',mode:'open'})).status,'Runner Unavailable');
 assert.ok(checked);await assert.rejects(access(writtenDir));
});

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

test('missing local Go and unknown exercise fail closed',async()=>{
 const r=createLocalGoRunner({enabled:true,runCommand:async()=>({code:1,output:''})});
 const status=await r.status();
 assert.equal(status.available,false);assert.equal(status.reason,'go_missing');
 assert.match(status.message,/Локальный Go не найден/);
 assert.equal((await r.run({exercise:'other',code:'x',mode:'full'})).status,'Internal Error');
 const playground=await r.run({exercise:'playground',code:'package main',mode:'program'});
 assert.equal(playground.status,'Runner Unavailable');assert.match(playground.message,/Локальный Go не найден/);
});

test('a failed Go probe is not cached, so rechecking finds a newly available toolchain',async()=>{
 let available=false,probes=0;
 const fake=async(cmd,args)=>{
  if(cmd==='go'&&args[0]==='version'){probes++;if(!available)return {code:1,output:''};return {code:0,output:'go version go1.26.2 linux/amd64'}}
  return {code:0,output:''};
 };
 const r=createLocalGoRunner({runCommand:fake});
 assert.equal((await r.status()).available,false);
 available=true;
 const found=await r.status();
 assert.equal(found.available,true);assert.equal(found.goVersion,'1.26');
 assert.equal((await r.status()).available,true);
 assert.equal(probes,2);
});

test('Go Playground builds then runs the binary, and formats with local gofmt',async()=>{
 const commands=[];
 const fake=withLocalGo(async(cmd,args,options)=>{
  if(isGo(cmd,args,'build')){
   commands.push({cmd,args,env:options.env});
   const dir=options.cwd;
   assert.equal(await readFile(dir+'/main.go','utf8'),'package main');
   await assert.rejects(access(dir+'/open_test.go'));
   assert.equal(options.env.GOPROXY,'off');
   assert.deepEqual(args.slice(0,2),['build','-o']);
   assert.ok(args[2].startsWith(dir));assert.equal(args[3],'.');
   return {code:0,output:''};
  }
  if(cmd==='gofmt'){commands.push({cmd,args});assert.equal(args.length,1);assert.ok(args[0].endsWith('/main.go'));return {code:0,output:'package main\n'}}
  if(cmd.endsWith('.academy-run-bin')){commands.push({cmd,args});return {code:0,output:'hello\n'}}
  return {code:0,output:''};
 });
 const runner=createLocalGoRunner({runCommand:fake});
 assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'program'})).output,'hello\n');
 assert.equal((await runner.run({exercise:'playground',code:'package main',mode:'format'})).status,'Formatted');
 assert.ok(commands.some(c=>c.cmd.endsWith('.academy-run-bin')));
});

test('playground build failure is a compilation error, not a runtime error',async()=>{
 const fake=withLocalGo(async(cmd,args)=>{
  if(isGo(cmd,args,'build'))return {code:1,output:'./main.go:3:6: syntax error: unexpected newline'};
  return {code:0,output:''};
 });
 const runner=createLocalGoRunner({runCommand:fake});
 const result=await runner.run({exercise:'playground',code:'package main',mode:'program'});
 assert.equal(result.status,'Compilation Error');assert.match(result.output,/syntax error/);
});

test('prepareImage and retryCleanup are status passthroughs with no downloads',async()=>{
 const calls=[];
 const fake=withLocalGo(async(cmd,args)=>{calls.push([cmd,...args]);return {code:0,output:''}});
 const r=createLocalGoRunner({runCommand:fake});
 assert.equal((await r.status()).available,true);
 assert.equal((await r.prepareImage()).available,true);
 assert.equal((await r.retryCleanup()).available,true);
 assert.equal(calls.some(c=>c.includes('pull')),false);
 assert.ok(calls.every(c=>c[0]==='go'&&c[1]==='version'));
});

test('custom go binary path is honoured for version probe and sibling gofmt',async()=>{
 const seen=[];
 const fake=async(cmd,args)=>{
  seen.push(cmd);
  if(args[0]==='version')return {code:0,output:'go version go1.24.3 linux/amd64'};
  if(cmd.endsWith('gofmt'))return {code:0,output:'package main\n'};
  return {code:0,output:''};
 };
 const r=createLocalGoRunner({goBinary:'/opt/go/bin/go',runCommand:fake});
 const status=await r.status();
 assert.equal(status.available,true);assert.equal(status.goVersion,'1.24');assert.equal(status.goPath,'/opt/go/bin/go');
 assert.equal((await r.run({exercise:'playground',code:'package main',mode:'format'})).status,'Formatted');
 assert.ok(seen.includes('/opt/go/bin/gofmt'));
});

test('multifile project stages nested files and runs isolated go test with cleanup',async()=>{
 let dir;
 const fake=withLocalGo(async(cmd,args,options)=>{
  if(isGo(cmd,args,'test')){
   dir=options.cwd;
   assert.equal(await readFile(dir+'/internal/task/task_test.go','utf8'),'package task');
   assert.match(await readFile(dir+'/go.mod','utf8'),/academy\.local\/project\n\ngo 1\.26\b/);
   assert.equal(options.env.GOPROXY,'off');assert.equal(options.env.GOTOOLCHAIN,'local');
   assert.deepEqual(args,['test','-count=1','-timeout=15s','./...']);
   return {code:0,output:'? no test files'};
  }
  return {code:0,output:''};
 });
 const r=createLocalGoRunner({runCommand:fake});
 const result=await r.runProject({files:[{path:'main.go',content:'package main'},{path:'internal/task/task_test.go',content:'package task'}],mode:'test'});
 assert.equal(result.status,'Completed');assert.match(result.message,/наличие тестов не проверяется/);
 await assert.rejects(access(dir));
 assert.equal((await r.runProject({files:[{path:'../x.go',content:''}],mode:'run'})).status,'Internal Error');
});
