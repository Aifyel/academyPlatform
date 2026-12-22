// Prepares goserver/assets/{dist,content} for the single-exe Go backend:
// builds the frontend (unless --skip-build) and copies dist/ and content/
// next to the Go sources so `go build` embeds them with //go:embed.
import {cpSync,existsSync,mkdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const ROOT=fileURLToPath(new URL('../',import.meta.url));

export function runNpm(args,cwd){
 const windows=process.platform==='win32';
 const cmd=windows?(process.env.ComSpec||'cmd.exe'):'npm';
 const commandArgs=windows?['/d','/s','/c','npm.cmd',...args]:args;
 const r=spawnSync(cmd,commandArgs,{cwd,stdio:'inherit',windowsHide:true,timeout:600000});
 if(r.error||r.status!==0)throw Error('Команда npm не завершена: '+args.join(' '));
}

export function prepareGoAssets({skipBuild=false,root=ROOT}={}){
 if(!skipBuild||!existsSync(join(root,'dist','index.html')))runNpm(['run','build'],root);
 if(!existsSync(join(root,'dist','index.html')))throw Error('Интерфейс не собран (dist/index.html отсутствует).');
 if(!existsSync(join(root,'content','catalog.json')))throw Error('Контент отсутствует (content/catalog.json).');
 const assets=join(root,'goserver','assets');
 rmSync(assets,{recursive:true,force:true});
 mkdirSync(join(assets,'dist'),{recursive:true});
 mkdirSync(join(assets,'content'),{recursive:true});
 cpSync(join(root,'dist'),join(assets,'dist'),{recursive:true,errorOnExist:true});
 cpSync(join(root,'content'),join(assets,'content'),{recursive:true,errorOnExist:true});
 // Lesson illustrations are embedded when present in content/lesson-assets;
 // the directory itself is optional for the Go build.
 mkdirSync(join(assets,'content','lesson-assets'),{recursive:true});
 // Keep the tracked placeholder so a fresh clone has the directory before
 // the first prepare run (only .keep is versioned; the rest is generated).
 writeFileSync(join(assets,'.keep'),'');
 return assets;
}

let main=false;
try{main=!!process.argv[1]&&pathToFileURL(realpathSync(resolve(process.argv[1]))).href===import.meta.url}catch{}
if(main){
 try{
  const assets=prepareGoAssets({skipBuild:process.argv.includes('--skip-build')});
  console.log('Ассеты Go backend подготовлены: '+assets);
 }catch(error){console.error(error.message);process.exitCode=1}
}
