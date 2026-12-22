import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {assemblePortable,fetchNodeLicense} from '../scripts/assemble-portable.js';
function setup(){const temp=mkdtempSync(join(tmpdir(),'academy-build-test-')),source=join(temp,'source'),out=join(temp,'result');mkdirSync(source);for(const dir of ['server','shared','content','dist','scripts','src']){mkdirSync(join(source,dir));writeFileSync(join(source,dir,'file.txt'),dir)}writeFileSync(join(source,'src','designMath.js'),'export const ok=true');for(const file of ['package.json','package-lock.json','README.md','RUNNER.md','INSTALL.md','PORTABLE.md','UPDATE.md','START.md','Start-Academy.cmd','Update-Academy.cmd','Install-Academy.cmd'])writeFileSync(join(source,file),file);for(const file of ['Start-Academy.ps1','check-installation.js','verify-server-process.js','Check-Portable.cmd','update-portable.js','Install-Academy.ps1','docker-prepare.ps1'])writeFileSync(join(source,'scripts',file),file);writeFileSync(join(source,'private.db'),'personal');mkdirSync(join(source,'.git'));writeFileSync(join(source,'.git','secret'),'private');const runtime=join(temp,'node.exe');writeFileSync(runtime,'not-a-real-node');return {temp,source,out,output:out,runtime,license:Buffer.alloc(1200,65),cleanup:()=>rmSync(temp,{recursive:true,force:true})}}
test('portable assembly copies explicit assets, embeds runtime, validates, and publishes only on success',async()=>{const f=setup();let verified=false;try{const result=await assemblePortable({...f,version:'22.22.3',install:async stage=>{mkdirSync(join(stage,'node_modules'));writeFileSync(join(stage,'node_modules','ok'),'yes')},verify:async(stage,runtime)=>{verified=true;assert.equal(runtime,join(stage,'runtime','node.exe'));assert.ok(existsSync(join(f.out,'BUILD_INCOMPLETE.txt')))}});assert.equal(verified,true);assert.equal(result,join(f.out,'GoBackendAcademy'));assert.equal(existsSync(join(f.out,'BUILD_INCOMPLETE.txt')),false);assert.equal(readFileSync(join(result,'runtime','node.exe'),'utf8'),'not-a-real-node');const installer=join(f.out,'installer');
 // Installed program stays runtime-only: старт, Docker-подготовка и зависимости.
 assert.ok(existsSync(join(result,'Start-Academy.cmd')));
 assert.ok(existsSync(join(result,'scripts','Start-Academy.ps1')));
 assert.ok(existsSync(join(result,'scripts','docker-prepare.ps1')));
 assert.ok(existsSync(join(result,'package.json')));
 assert.ok(!existsSync(join(result,'package-lock.json')));
 // Установочные и обслуживающие файлы ушли в соседнюю папку installer/.
 assert.ok(existsSync(join(installer,'Install-Academy.cmd')));
 assert.ok(existsSync(join(installer,'Update-Academy.cmd')));
 assert.ok(existsSync(join(installer,'Check-Portable.cmd')));
 assert.ok(existsSync(join(installer,'Install-Academy.ps1')));
 assert.ok(existsSync(join(installer,'docker-prepare.ps1')));
 assert.ok(existsSync(join(installer,'check-installation.js')));
 assert.ok(existsSync(join(installer,'verify-server-process.js')));
 assert.ok(existsSync(join(installer,'update-portable.js')));
 assert.ok(existsSync(join(installer,'START.md')));
 assert.ok(existsSync(join(installer,'UPDATE.md')));
 assert.ok(!existsSync(join(result,'Install-Academy.cmd')));
 assert.ok(!existsSync(join(result,'Update-Academy.cmd')));
 assert.ok(!existsSync(join(result,'Check-Portable.cmd')));
 assert.ok(!existsSync(join(result,'START.md')));
 assert.ok(!existsSync(join(result,'UPDATE.md')));
 assert.ok(!existsSync(join(result,'scripts','check-installation.js')));
 assert.ok(!existsSync(join(result,'scripts','update-portable.js')));
 assert.ok(!existsSync(join(result,'private.db')));
 assert.ok(!existsSync(join(result,'.git')));const m=JSON.parse(readFileSync(join(result,'portable.json'),'utf8'));assert.equal(m.nodeVersion,'22.22.3');assert.match(m.nodeSha256,/^[a-f0-9]{64}$/);assert.equal('runnerImage' in m,false)}finally{f.cleanup()}});
test('assembly refuses existing output, project output and personal data folder without modifying them',async()=>{const f=setup();try{mkdirSync(f.out);writeFileSync(join(f.out,'keep'),'data');const options={...f,install:()=>{},verify:()=>{}};await assert.rejects(assemblePortable(options),/уже существует/);assert.equal(readFileSync(join(f.out,'keep'),'utf8'),'data');await assert.rejects(assemblePortable({...options,output:join(f.source,'release')}),/вне исходного/);assert.equal(existsSync(join(f.source,'release')),false);const data=join(f.temp,'data');mkdirSync(data);await assert.rejects(assemblePortable({...options,output:join(data,'release'),dataRoot:data}),/папке данных/);assert.equal(existsSync(join(data,'release')),false)}finally{f.cleanup()}});
test('failed dependency install leaves an explicit incomplete marker and never publishes',async()=>{const f=setup();try{await assert.rejects(assemblePortable({...f,install:()=>{throw Error('failed')},verify:()=>assert.fail('should not verify')}),/failed/);assert.ok(existsSync(join(f.out,'BUILD_INCOMPLETE.txt')));assert.ok(!existsSync(join(f.out,'GoBackendAcademy')))}finally{f.cleanup()}});
test('source links and malformed license versions are rejected',async t=>{const f=setup();try{await assert.rejects(fetchNodeLicense('22.1.0?other=1'),/Некорректная версия/);try{symlinkSync(join(f.temp,'node.exe'),join(f.source,'content','link'))}catch(e){if(process.platform==='win32'){t.skip('symlink creation unavailable');return}throw e}await assert.rejects(assemblePortable({...f,install:()=>{},verify:()=>{}}),/Символьная ссылка/);assert.ok(!existsSync(f.out))}finally{f.cleanup()}});
test('launcher chooses bundled Node and fails closed if it is missing',()=>{const script=readFileSync(new URL('../scripts/Start-Academy.ps1',import.meta.url),'utf8');assert.match(script,/portable\.json/);assert.match(script,/\$node = \$BundledNode/);assert.match(script,/Встроенный Node\.js отсутствует/);assert.match(script,/\$r\.status -eq 'ok'/);assert.match(script,/instance-identity\.js/);assert.match(script,/\$r\.identity -ceq \$ExpectedIdentity/)});
test('optional disposable production assembly runs bundled local checks',{skip:process.env.ACADEMY_PACKAGE_INTEGRATION!=='1',timeout:180000},async()=>{const temp=mkdtempSync(join(tmpdir(),'academy-package-real-'));try{const license=await fetchNodeLicense(process.versions.node);const out=await assemblePortable({output:join(temp,'out'),license});assert.ok(existsSync(join(out,'runtime','node.exe')));assert.ok(existsSync(join(out,'node_modules','@electric-sql','pglite','package.json')));assert.ok(!existsSync(join(out,'node_modules','vite')));assert.ok(!existsSync(join(out,'academy.db')))}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100})}});


test('assembly rejects output under a data directory reached through a link',async t=>{const f=setup();try{const real=join(f.temp,'real'),alias=join(f.temp,'alias');mkdirSync(real);try{symlinkSync(real,alias,process.platform==='win32'?'junction':'dir')}catch(e){if(process.platform==='win32'&&['EPERM','EACCES'].includes(e.code)){t.skip('junction creation unavailable');return}throw e}const data=join(alias,'data');mkdirSync(join(real,'data'));await assert.rejects(assemblePortable({...f,output:join(real,'data','release'),dataRoot:data}),/папке данных/);assert.equal(existsSync(join(real,'data','release')),false);
 }finally{f.cleanup()}});

test('assembly rejects a dangling data-directory link without creating output',async t=>{const f=setup();try{const link=join(f.temp,'broken');try{symlinkSync(join(f.temp,'missing'),link,process.platform==='win32'?'junction':'dir')}catch(e){if(process.platform==='win32'&&['EPERM','EACCES'].includes(e.code)){t.skip('junction creation unavailable');return}throw e}await assert.rejects(assemblePortable({...f,dataRoot:link}),/ссылка|ENOENT/i);assert.equal(existsSync(f.out),false)}finally{f.cleanup()}});


test('assembly honors ACADEMY_DATA_DIR when protecting user data',async()=>{const f=setup(),before=process.env.ACADEMY_DATA_DIR;try{const data=join(f.temp,'custom-data');mkdirSync(data);process.env.ACADEMY_DATA_DIR=data;await assert.rejects(assemblePortable({...f,output:join(data,'release')}),/папке данных/);assert.equal(existsSync(join(data,'release')),false)}finally{if(before===undefined)delete process.env.ACADEMY_DATA_DIR;else process.env.ACADEMY_DATA_DIR=before;f.cleanup()}});
