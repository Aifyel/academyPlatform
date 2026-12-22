import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {unzipSync,strFromU8} from 'fflate';
import {packPortableArchive} from '../server/portable-archive.js';

function program(temp,name='program'){
 const dir=join(temp,name);mkdirSync(join(dir,'runtime'),{recursive:true});mkdirSync(join(dir,'server'),{recursive:true});
 writeFileSync(join(dir,'portable.json'),'{"format":"go-backend-academy-portable"}');
 writeFileSync(join(dir,'runtime','node.exe'),'fake-node-bytes');
 writeFileSync(join(dir,'server','index.js'),'console.log(1)');
 writeFileSync(join(dir,'Start-Academy.cmd'),'@echo off');
 return dir;
}

test('archive packs program files at the root and round-trips through unzip',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'academy-archive-'));try{
  const dir=program(temp),archive=join(temp,'GoBackendAcademy.zip');
  const result=await packPortableArchive({programDir:dir,archivePath:archive});
  assert.equal(result.files,4);assert.ok(result.bytes>0);
  const entries=unzipSync(readFileSync(archive));
  assert.deepEqual(Object.keys(entries).sort(),['Start-Academy.cmd','portable.json','runtime/node.exe','server/index.js']);
  assert.equal(strFromU8(entries['runtime/node.exe']),'fake-node-bytes');
  assert.equal(strFromU8(entries['server/index.js']),'console.log(1)');
  assert.ok(!existsSync(`${archive}.tmp`));
 }finally{rmSync(temp,{recursive:true,force:true})}
});

test('archive refuses incomplete builds, foreign directories and links without leaving files',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'academy-archive-'));try{
  const dir=program(temp);writeFileSync(join(dir,'BUILD_INCOMPLETE.txt'),'no');
  await assert.rejects(packPortableArchive({programDir:dir,archivePath:join(temp,'x.zip')}),/BUILD_INCOMPLETE/);
  rmSync(join(dir,'BUILD_INCOMPLETE.txt'));
  await assert.rejects(packPortableArchive({programDir:dir,archivePath:join(dir,'x.zip')}),/внутри каталога программы/);
  const bare=join(temp,'bare');mkdirSync(bare);writeFileSync(join(bare,'file.txt'),'x');
  await assert.rejects(packPortableArchive({programDir:bare,archivePath:join(temp,'y.zip')}),/portable\.json/);
  try{symlinkSync(join(dir,'server','index.js'),join(dir,'link.js'))}catch{/* ссылки могут быть недоступны */}
  if(existsSync(join(dir,'link.js')))await assert.rejects(packPortableArchive({programDir:dir,archivePath:join(temp,'z.zip')}),/Символическая ссылка/);
  assert.equal(existsSync(join(temp,'x.zip')),false);assert.equal(existsSync(join(temp,'x.zip.tmp')),false);
 }finally{rmSync(temp,{recursive:true,force:true})}
});
test('delivery archive separates installer files from the runtime program folder',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'academy-delivery-'));try{
  const dir=program(temp,'GoBackendAcademy');const installer=join(temp,'installer');mkdirSync(join(installer,'scripts'),{recursive:true});
  writeFileSync(join(installer,'Install-Academy.ps1'),'$installer');
  writeFileSync(join(installer,'Install-Academy.cmd'),'@echo off');
  writeFileSync(join(installer,'check-installation.js'),'// check');
  const archive=join(temp,'GoBackendAcademy-Setup.zip');
  const result=await packPortableArchive({programDir:dir,installerDir:installer,archivePath:archive});
  const entries=unzipSync(readFileSync(archive));const names=Object.keys(entries).sort();
  assert.deepEqual(names,['Start-Academy.cmd','installer/Install-Academy.cmd','installer/Install-Academy.ps1','installer/check-installation.js','program/Start-Academy.cmd','program/portable.json','program/runtime/node.exe','program/server/index.js']);
  assert.match(strFromU8(entries['Start-Academy.cmd']),/installer\\Install-Academy\.ps1/);
  assert.match(strFromU8(entries['Start-Academy.cmd']),/GoBackendAcademy\\Start-Academy\.cmd/);
  assert.ok(result.files===8);
 }finally{rmSync(temp,{recursive:true,force:true})}
});
