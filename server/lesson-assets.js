import {openSync,closeSync,fstatSync,lstatSync,realpathSync,readSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validLessonAssetPath} from '../shared/lesson-assets.js';
import {isWithin} from './static.js';
export const defaultLessonAssetsRoot=fileURLToPath(new URL('../content/lesson-assets/',import.meta.url));
export const MAX_LESSON_IMAGE_BYTES=4*1024*1024,MAX_LESSON_IMAGE_PIXELS=16000000;
// Checks framing and image dimensions, not PNG chunk CRCs or image decoding.
export function validLessonPng(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<45||bytes.length>MAX_LESSON_IMAGE_BYTES||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return false;
 let at=8,first=true,hasData=false,hasEnd=false;
 while(at+12<=bytes.length){const len=bytes.readUInt32BE(at);if(len>bytes.length-at-12)return false;const type=bytes.toString('ascii',at+4,at+8);if(!/^[A-Za-z]{4}$/.test(type))return false;
  if(first){if(type!=='IHDR'||len!==13)return false;const width=bytes.readUInt32BE(at+8),height=bytes.readUInt32BE(at+12);if(!width||!height||width>4096||height>4096||width*height>MAX_LESSON_IMAGE_PIXELS)return false;first=false}
  else if(type==='IHDR'||type==='acTL'||type==='fcTL'||type==='fdAT')return false;
  if(type==='IDAT')hasData=true;if(type==='IEND'){if(len!==0||!hasData||at+12!==bytes.length)return false;hasEnd=true;break}at+=12+len;
 }
 return !first&&hasEnd;
}
export function readLessonAsset(asset,root=defaultLessonAssetsRoot){
 if(!validLessonAssetPath(asset))throw Error('Недопустимый путь иллюстрации.');
 if(lstatSync(root).isSymbolicLink())throw Error('Ссылка на каталог иллюстраций запрещена.');
 const base=realpathSync(root);let candidate=base;
 for(const segment of asset.split('/')){candidate=path.join(candidate,segment);if(lstatSync(candidate).isSymbolicLink())throw Error('Ссылки в пути иллюстрации запрещены.')}
 const real=realpathSync(candidate);if(!isWithin(base,real))throw Error('Иллюстрация находится вне каталога.');
 let fd;try{fd=openSync(real,'r');const stat=fstatSync(fd);if(!stat.isFile()||stat.size>MAX_LESSON_IMAGE_BYTES||stat.size<45)throw Error('Некорректный размер иллюстрации.');const bytes=Buffer.alloc(stat.size);let offset=0;while(offset<bytes.length){const n=readSync(fd,bytes,offset,bytes.length-offset,offset);if(!n)throw Error('Неполная иллюстрация.');offset+=n}if(!validLessonPng(bytes))throw Error('Некорректное или неподдерживаемое PNG-изображение.');return bytes}finally{if(fd!==undefined)closeSync(fd)}
}
