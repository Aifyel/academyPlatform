import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createApp } from './app.js';
import {defaultDataDirectory,instanceIdentity} from './instance-identity.js';

const dataDir=defaultDataDirectory();
const identity=instanceIdentity({dataDirectory:dataDir});
const port=Number(process.env.PORT || 3001);
if(!Number.isInteger(port)||port<0||port>65535)throw Error('Некорректный порт сервера.');
// Reserve the port before opening the profile or running migrations. No request
// can be dispatched until the synchronous initialization callback completes.
const server=createServer();
let app,shuttingDown=false;
function shutdown(){
 if(shuttingDown)return;
 shuttingDown=true;
 if(!server.listening)return; // A pending listen will be closed by its callback.
 console.log('Остановка Go Backend Academy...');
 app?.beginDrain();
 server.close(async()=>{
  let failed=false;
  if(app){
   try{await app.waitForDrain();await app.closeLabs()}catch(e){failed=true;console.error('Не удалось закрыть все лаборатории:',e)}
   try{app.db.close()}catch(e){failed=true;console.error('Не удалось закрыть базу:',e)}
  }
  process.exit(failed?1:0);
 });
}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
server.on('error',error=>{console.error('Не удалось запустить локальный сервер:',error.message);process.exitCode=1});
server.listen(port,'127.0.0.1',()=>{
 if(shuttingDown){server.close();return}
 try{
  mkdirSync(dataDir,{recursive:true});
  app=createApp(join(dataDir,'academy.db'),{server,onShutdown:shutdown,healthIdentity:identity});
  console.log(`Go Backend Academy: http://127.0.0.1:${server.address().port} | Данные: ${dataDir}`);
 }catch(error){
  console.error('Не удалось открыть данные приложения:',error);
  process.exitCode=1;
  server.close();
 }
});
