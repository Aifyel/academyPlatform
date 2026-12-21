// Installs the portable program directly from a source checkout: the files
// needed for installation (server, shared, content, src, scripts and the
// .cmd launchers) already lie in the source folder, so no previously built
// GoBackendAcademy-Setup.zip or portable.json is required here. The existing
// portable assembly (assemble-portable.js) validates the content, builds the
// frontend in the source folder, embeds the current Node.js runtime with its
// license, installs production dependencies into a staging directory and
// verifies the result; this script only orchestrates that assembly in a
// temporary directory outside the source folder and moves the finished
// program into the destination next to the installer (by default the
// GoBackendAcademy subfolder of the source folder). The user's data folder
// is never touched: assembling refuses output inside the source data folder,
// and the destination guard below refuses the data folder as well.
import {cpSync,existsSync,mkdtempSync,mkdirSync,readdirSync,realpathSync,renameSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,relative,resolve,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {assemblePortable,buildSource,fetchNodeLicense,installSourceDependencies} from './assemble-portable.js';

const SOURCE_ROOT=fileURLToPath(new URL('../',import.meta.url));
const USAGE='Использование: node scripts/install-from-source.js [--source <папка-исходников>] [--destination <каталог-установки>] [--skip-verify]';
const contained=(parent,child)=>{const rel=relative(parent,child);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+(process.platform==='win32'?'\\':'/')))};
function moveDirectory(from,to){
 if(existsSync(to)){
  if(!statSync(to).isDirectory()||readdirSync(to).length>0)throw Error(`Каталог установки уже существует и не пуст: ${to}`);
  rmSync(to,{recursive:true,force:true});
 }
 mkdirSync(dirname(to),{recursive:true});
 try{renameSync(from,to)}catch(e){
  if(e.code!=='EXDEV'&&e.code!=='EPERM')throw e;
  cpSync(from,to,{recursive:true,errorOnExist:true});rmSync(from,{recursive:true,force:true});
 }
}
export async function installFromSource({source=SOURCE_ROOT,destination,runtime=process.execPath,version=process.versions.node,license,build,assemble=assemblePortable,fetchLicense=fetchNodeLicense,skipVerify=false,verify,install}={}){
 const sourcePath=realpathSync(resolve(source));
 const target=resolve(destination||join(sourcePath,'GoBackendAcademy'));
 for(const marker of [['package.json'],['server','index.js'],['src','main.jsx'],['scripts','assemble-portable.js'],['scripts','Install-Academy.ps1']]){
  if(!existsSync(join(sourcePath,...marker)))throw Error(`В папке ${sourcePath} не найден обязательный файл исходников: ${join(...marker)}. Установка из исходников возможна только из полной папки исходного кода.`);
 }
 if(target===sourcePath)throw Error('Каталог установки не должен совпадать с папкой исходников.');
 if(contained(join(sourcePath,'data'),target))throw Error('Каталог установки не должен находиться в папке данных исходников (data).');
 if(contained(target,sourcePath))throw Error('Папка исходников не должна находиться внутри каталога установки.');
 if(existsSync(target)&&(!statSync(target).isDirectory()||readdirSync(target).length>0))throw Error(`Каталог установки уже существует и не пуст: ${target}. Выберите другой каталог или удалите старый вручную после остановки приложения.`);
 const nodeLicense=license||await fetchLicense(version);
 if(build)await build(sourcePath);else{
  if(!existsSync(join(sourcePath,'node_modules','vite','package.json')))installSourceDependencies(sourcePath);
  buildSource(sourcePath);
 }
 const tempRoot=mkdtempSync(join(tmpdir(),'academy-source-install-'));
 try{
  const options={output:join(tempRoot,'build'),source:sourcePath,runtime,version,license:nodeLicense};
  if(skipVerify)options.verify=async()=>{};else if(verify)options.verify=verify;
  if(install)options.install=install;
  const programDir=await assemble(options);
  moveDirectory(programDir,target);
  return target;
 }finally{rmSync(tempRoot,{recursive:true,force:true})}
}
export function parseInstallArgs(argv){
 const options={};
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];
  if(arg==='--skip-verify')options.skipVerify=true;
  else if(arg==='--source'||arg==='--destination'){
   const value=argv[++i];
   if(!value||value.startsWith('--'))throw Error(USAGE);
   options[arg.slice(2)]=value;
  }else throw Error(USAGE);
 }
 return options;
}
async function main(){
 if(process.platform!=='win32'||process.arch!=='x64')throw Error('Установка из исходников поддерживается только на Windows x64 с Node.js x64.');
 const [major,minor]=process.versions.node.split('.').map(Number);if(major<22||(major===22&&minor<13))throw Error('Для установки из исходников нужен Node.js 22.13 или новее.');
 const destination=await installFromSource(parseInstallArgs(process.argv.slice(2)));
 console.log(`Программа установлена из исходников рядом с установщиком: ${destination}. Запуск: Start-Academy.cmd в этом каталоге. Данные приложение создаст в соседней папке data.`);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e.message);process.exitCode=1});
