// Assembles the v2 single-exe delivery: Go binary with embedded UI/content
// plus the installer/ and program/ layout used by the Node.js releases.
// Replaces the bundled Node.js runtime (runtime/node.exe) with the compiled
// academy.exe; the installer's runtime checks treat that file as the engine.
import {copyFileSync,cpSync,existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,readdirSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {basename,dirname,join,relative,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareGoAssets} from './prepare-go-assets.js';
import {packPortableArchive} from '../server/portable-archive.js';

const SOURCE=fileURLToPath(new URL('../',import.meta.url));
const contained=(parent,child)=>{const rel=relative(parent,child);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+(process.platform==='win32'?'\\\\':'/')))};
function checkNoLinks(path){const s=lstatSync(path);if(s.isSymbolicLink())throw Error(`Символьная ссылка в исходных файлах: ${path}`);if(s.isDirectory())for(const name of readdirSync(path))checkNoLinks(join(path,name));else if(!s.isFile())throw Error(`Неподдерживаемый исходный файл: ${path}`)}
async function sha256(path){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex')}
function runGo(args,cwd,env){const r=spawnSync('go',args,{cwd,stdio:'inherit',env:{...process.env,...env}});if(r.error||r.status!==0)throw Error('Команда go не завершена: '+args.join(' '))}
function buildGoExe(source,output,env){
 const goDir=join(source,'goserver');
 mkdirSync(dirname(output),{recursive:true});
 runGo(['build','-trimpath','-o',output,'.'],goDir,env);
}
function loadPortableTemplate(source){
 const manifest=JSON.parse(readFileSync(join(source,'package.json'),'utf8'));
 // The engine file name inside the delivery: keep the name the launcher and
 // installer historically check, so the whole install tooling works across
 // the Node/Go switch with only the binary swapped.
 return manifest;
}
export async function assembleGoPortable({output,source=SOURCE,skipBuild=false,goExe,env}={}){
 if(typeof output!=='string'||!output.trim())throw Error('Укажите новый выходной каталог.');
 const root=realpathSync(source),out=resolve(output),parent=realpathSync(dirname(out)),actual=join(parent,basename(out));
 if(contained(root,actual))throw Error('Выходной каталог должен находиться вне исходного репозитория.');
 if(existsSync(actual))throw Error('Выходной каталог уже существует; перезапись запрещена.');
 const pkg=loadPortableTemplate(root);
 // Prepare embedded assets and build the single executable.
 prepareGoAssets({skipBuild,root});
 const exeName=goExe?basename(goExe):'academy.exe';
 const tmpExe=join(parent,`.academy-go-${process.pid}.exe`);
 buildGoExe(root,tmpExe,env);
 if(!existsSync(tmpExe)||statSync(tmpExe).size<1000000)throw Error('Собранный academy.exe отсутствует или подозрительно мал.');
 const exeHash=await sha256(tmpExe);
 mkdirSync(actual);
 const marker=join(actual,'BUILD_INCOMPLETE.txt');writeFileSync(marker,'Сборка не завершена. Не запускайте файлы этого каталога.\n');
 try{
  const program=join(actual,'program'),installer=join(actual,'installer');
  mkdirSync(program);mkdirSync(installer);
  // program/: only the runtime payload.
  mkdirSync(join(program,'runtime'));
  copyFileSync(tmpExe,join(program,'runtime','node.exe'));
  for(const item of ['Start-Academy.cmd'])copyFileSync(join(root,item),join(program,item));
  mkdirSync(join(program,'scripts'));
  for(const item of ['Start-Academy.ps1','docker-prepare.ps1'])copyFileSync(join(root,'scripts',item),join(program,'scripts',item));
  writeFileSync(join(program,'portable.json'),JSON.stringify({format:'go-backend-academy-portable',engine:'go',binary:'runtime/node.exe',binaryName:exeName,binarySha256:exeHash,name:pkg.name,version:pkg.version},null,2)+'\n');
  // installer/: install/update/check tooling and operator docs.
  for(const item of ['Install-Academy.ps1','docker-prepare.ps1','check-installation.js','verify-server-process.js','update-portable.js'])copyFileSync(join(root,'scripts',item),join(installer,item));
  for(const item of ['START.md','UPDATE.md'])copyFileSync(join(root,item),join(installer,item));
  copyFileSync(join(root,'Update-Academy.cmd'),join(installer,'Update-Academy.cmd'));
  copyFileSync(join(root,'scripts','Check-Portable.cmd'),join(installer,'Check-Portable.cmd'));
  copyFileSync(join(root,'Start-Academy.cmd'),join(installer,'Start-Academy.cmd'));
  if(existsSync(join(root,'Install-Academy.cmd')))copyFileSync(join(root,'Install-Academy.cmd'),join(installer,'Install-Academy.cmd'));
  for(const item of [join(program,'runtime','node.exe'),join(program,'Start-Academy.cmd'),join(program,'scripts','Start-Academy.ps1'),join(installer,'Install-Academy.ps1')])checkNoLinks(item);
  rmSync(marker);
  return {output:actual,exe:join(program,'runtime','node.exe'),sha256:exeHash,version:pkg.version};
 }finally{
  rmSync(tmpExe,{force:true});
 }
}
let main=false;
try{main=!!process.argv[1]&&process.argv[1].includes('assemble-go-portable')}catch{}
if(main){
 const outArg=process.argv.indexOf('--out');
 if(outArg<0||!process.argv[outArg+1]){console.error('Usage: node scripts/assemble-go-portable.js --out <новый-каталог> [--archive <zip>] [--skip-build]');process.exit(2)}
 assembleGoPortable({output:process.argv[outArg+1],skipBuild:process.argv.includes('--skip-build')})
  .then(async r=>{
   console.log(`Go-сборка готова: ${r.output} (academy.exe sha256 ${r.sha256}, version ${r.version})`);
   const archiveArg=process.argv.indexOf('--archive');
   if(archiveArg!==-1){
    const archive=process.argv[archiveArg+1];
    if(!archive||archive.startsWith('--'))throw Error('Укажите файл архива после --archive.');
    const packed=await packPortableArchive({programDir:join(r.output,'program'),installerDir:join(r.output,'installer'),archivePath:resolve(archive)});
    console.log(`Архив поставки готов: ${packed.archivePath} (${packed.files} файлов, ${packed.bytes} байт)`);
   }
  })
  .catch(error=>{console.error(error.message);process.exitCode=1});
}
