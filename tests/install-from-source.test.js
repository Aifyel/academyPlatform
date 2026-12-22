import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,unlinkSync,writeFileSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ensureSourceDependencies,installFromSource,parseInstallArgs} from '../scripts/install-from-source.js';

function fixture(){
 const temp=realpathSync(mkdtempSync(join(tmpdir(),'academy-source-install-test-')));
 const source=join(temp,'source');
 for(const [dir,file] of [['server','index.js'],['src','main.jsx'],['scripts','assemble-portable.js'],['scripts','Install-Academy.ps1']]){
  mkdirSync(join(source,dir),{recursive:true});writeFileSync(join(source,dir,file),'ok');
 }
 writeFileSync(join(source,'package.json'),'{}');
 for(const file of ['Start-Academy.cmd','Update-Academy.cmd','START.md','UPDATE.md'])writeFileSync(join(source,file),file);
 writeFileSync(join(source,'scripts','Check-Portable.cmd'),'cmd');writeFileSync(join(source,'scripts','update-portable.js'),'ok');
 return {temp,source,cleanup:()=>rmSync(temp,{recursive:true,force:true})};
}
async function fakeAssemble({output,license}){
 assert.ok(Buffer.isBuffer(license)&&license.length>=1000);
 const program=join(output,'GoBackendAcademy');
 mkdirSync(join(program,'server'),{recursive:true});
 writeFileSync(join(program,'portable.json'),'{}');
 writeFileSync(join(program,'server','index.js'),'assembled');
 return program;
}

test('installs the assembled program into the default subfolder next to the source installer',async()=>{
 const f=fixture();let built=null;
 try{
  const destination=await installFromSource({source:f.source,license:Buffer.alloc(1200,65),build:src=>{built=src},assemble:fakeAssemble,fetchLicense:async()=>{throw Error('license must not be fetched when injected')}});
  assert.equal(destination,join(f.source,'GoBackendAcademy'));
  assert.equal(built,realpathSync(f.source));
  assert.equal(readFileSync(join(destination,'server','index.js'),'utf8'),'assembled');
 }finally{f.cleanup()}
});

test('installs into an explicit destination outside the source folder',async()=>{
 const f=fixture();
 try{
  const target=join(f.temp,'installed');
  const destination=await installFromSource({source:f.source,destination:target,license:Buffer.alloc(1200,65),build:()=>{},assemble:fakeAssemble});
  assert.equal(destination,target);
  assert.ok(existsSync(join(target,'portable.json')));
 }finally{f.cleanup()}
});

test('refuses non-empty destination, source itself and the source data folder without building',async()=>{
 const f=fixture();let built=false;
 try{
  const busy=join(f.temp,'busy');mkdirSync(busy);writeFileSync(join(busy,'old.txt'),'old');
  const base={source:f.source,license:Buffer.alloc(1200,65),build:()=>{built=true},assemble:fakeAssemble};
  await assert.rejects(installFromSource({...base,destination:busy}),/уже существует и не пуст/);
  await assert.rejects(installFromSource({...base,destination:f.source}),/совпадать/);
  await assert.rejects(installFromSource({...base,destination:join(f.source,'data','program')}),/папке данных/);
  assert.equal(built,false);
 }finally{f.cleanup()}
});

test('refuses an incomplete source folder',async()=>{
 const f=fixture();
 try{
  unlinkSync(join(f.source,'src','main.jsx'));
  await assert.rejects(installFromSource({source:f.source,license:Buffer.alloc(1200,65),build:()=>{},assemble:fakeAssemble}),/не найден обязательный файл исходников/);
 }finally{f.cleanup()}
});

test('loads the portable assembly lazily so a fresh source folder can start without node_modules',()=>{
 const script=readFileSync(new URL('../scripts/install-from-source.js',import.meta.url),'utf8');
 assert.doesNotMatch(script,/^import .*assemble-portable\.js.*$/m);
 assert.match(script,/import\('\.\/assemble-portable\.js'\)/);
});

test('installs source dependencies only when fflate or vite are missing',()=>{
 const f=fixture();
 try{
  let calls=0;
  const fakeInstall=src=>{calls++;for(const pkg of ['fflate','vite']){mkdirSync(join(src,'node_modules',pkg),{recursive:true});writeFileSync(join(src,'node_modules',pkg,'package.json'),'{}')}};
  ensureSourceDependencies(f.source,fakeInstall);
  assert.equal(calls,1);
  ensureSourceDependencies(f.source,()=>{throw Error('must not reinstall')});
  assert.equal(calls,1);
 }finally{f.cleanup()}
});

test('parses install-from-source command line',()=>{
 assert.deepEqual(parseInstallArgs(['--destination','D:\\Acad','--skip-verify']),{destination:'D:\\Acad',skipVerify:true});
 assert.deepEqual(parseInstallArgs([]),{});
 assert.throws(()=>parseInstallArgs(['--nope']),/install-from-source\.js/);
});
