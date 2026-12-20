import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {request as httpRequest} from 'node:http';
import {createApp} from '../server/app.js';
import {isWithin} from '../server/static.js';

test('cross-platform path containment respects boundaries and Windows drives',()=>{
 assert.equal(isWithin('C:\\app\\dist','C:\\app\\dist\\assets\\index.js',path.win32),true);
 assert.equal(isWithin('C:\\app\\dist','C:\\app\\dist-other\\secret',path.win32),false);
 assert.equal(isWithin('C:\\app\\dist','D:\\elsewhere\\file',path.win32),false);
 assert.equal(isWithin('/app/dist','/app/dist-other/file',path.posix),false);
});
async function request(port,url,headers={},method='GET'){return await new Promise((resolve,reject)=>{const req=httpRequest({host:'127.0.0.1',port,path:url,headers,method},res=>{let body='';res.setEncoding('utf8');res.on('data',s=>body+=s);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}))});req.on('error',reject);req.end()})}
test('static serving handles assets, navigation, unsafe paths and symlinks',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'academy-static-'));const root=path.join(dir,'dist');mkdirSync(path.join(root,'assets'),{recursive:true});writeFileSync(path.join(root,'index.html'),'<html>app</html>');writeFileSync(path.join(root,'assets','app.js'),'const value=1;');writeFileSync(path.join(dir,'secret.txt'),'secret');
 let symlink=false;try{symlinkSync(path.join(dir,'secret.txt'),path.join(root,'assets','link.txt'));symlink=true}catch(e){if(!['EPERM','EACCES','ENOSYS'].includes(e.code))throw e}
 const app=createApp(':memory:',{staticDir:root});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const port=app.server.address().port;
 try{
  let r=await request(port,'/');assert.equal(r.status,200);assert.match(r.headers['content-type'],/^text\/html/);assert.match(r.body,/app/);
  r=await request(port,'/assets/app.js');assert.equal(r.status,200);assert.match(r.headers['content-type'],/^text\/javascript/);assert.equal(r.body,'const value=1;');
  r=await request(port,'/assets/missing.js',{accept:'text/html'});assert.equal(r.status,404);
  r=await request(port,'/learning',{accept:'text/html'});assert.equal(r.status,200);assert.match(r.body,/app/);
  assert.equal((await request(port,'/learning',{accept:'application/json'})).status,404);
  assert.equal((await request(port,'/%2e%2e%2fsecret.txt')).status,403);
  assert.equal((await request(port,'/assets/%5c..%5csecret.txt')).status,403);
  assert.equal((await request(port,'/%00')).status,403);
  assert.equal((await request(port,'/%zz')).status,400);
  assert.equal((await request(port,'/.hidden')).status,403);
  assert.equal((await request(port,'/assets/app.js%3Asecret')).status,403);
  assert.equal((await request(port,'/assets/CON.txt')).status,403);
  if(symlink)assert.equal((await request(port,'/assets/link.txt')).status,403);
  r=await request(port,'/assets/app.js',{},'HEAD');assert.equal(r.status,200);assert.equal(r.body,'');assert.equal(Number(r.headers['content-length']),14);
 }finally{await new Promise(r=>app.server.close(r));app.db.close();rmSync(dir,{recursive:true,force:true})}
});
