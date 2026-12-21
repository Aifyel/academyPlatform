import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const catalog=JSON.parse(readFileSync(new URL('../content/catalog.json',import.meta.url),'utf8'));
const entries=[];
for(const lesson of catalog.lessons){
 for(const block of lesson.content.blocks){
  if(block.type==='code'&&block.language==='go'&&block.text.includes('package main')&&block.text.includes('func main()'))entries.push({lesson:lesson.id,source:block.text});
 }
}

test('every published package-main Go example runs with trusted Go',{skip:!process.env.ACADEMY_TEST_GO,timeout:300000},()=>{
 assert.equal(entries.length,20);
 const root=mkdtempSync(join(tmpdir(),'academy-published-go-'));
 try{
  writeFileSync(join(root,'go.mod'),'module audit.local/published\n\ngo 1.26\n');
  entries.forEach((entry,i)=>{
   const dir=join(root,'example'+i);mkdirSync(dir);
   if(entry.lesson==='go-modules-packages'){
    const lesson=catalog.lessons.find(l=>l.id===entry.lesson);
    writeFileSync(join(dir,'go.mod'),lesson.content.blocks.find(b=>b.type==='code'&&b.language==='text').text);
    mkdirSync(join(dir,'greeting'));
    writeFileSync(join(dir,'greeting','greeting.go'),lesson.content.blocks.find(b=>b.type==='code'&&b.language==='go'&&b.text.includes('package greeting')).text);
   }
   writeFileSync(join(dir,'main.go'),entry.source);
  });
  for(const [i,entry] of entries.entries()){
   const dir=join(root,'example'+i),ownModule=entry.lesson==='go-modules-packages';
   const result=spawnSync(process.env.ACADEMY_TEST_GO,['run',ownModule?'.':'./example'+i],{cwd:ownModule?dir:root,encoding:'utf8',timeout:60000,env:{...process.env,GOWORK:'off',GOPROXY:'off',GOTOOLCHAIN:'local'}});
   assert.equal(result.status,0,entry.lesson+': '+(result.error||'')+'\n'+result.stdout+'\n'+result.stderr);
   assert.ok(result.stdout.trim().length>0,entry.lesson+': example produced no output');
  }
 }finally{rmSync(root,{recursive:true,force:true})}
});
