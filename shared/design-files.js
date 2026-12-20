import {validateDesign} from '../server/designs.js';
import {defaultInputs} from '../src/designMath.js';
// Imported diagrams become a new unsaved draft; never overwrite an existing scheme.
export const MAX_DESIGN_FILE_BYTES=1024*1024;
const MAX_REQUEST_BYTES=200000;
export function parseDesignFile(raw){
 let data;try{data=JSON.parse(raw)}catch{throw new Error('Файл не содержит корректный JSON')}
 if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Некорректный файл схемы');
 const error=validateDesign(data.title,data.diagram);if(error)throw new Error(error);
 const diagram={...data.diagram,model:data.diagram.model??{...defaultInputs}};
 // This upper bound includes the version field used when updating a saved scheme.
 if(new TextEncoder().encode(JSON.stringify({title:data.title,diagram,version:1})).byteLength>MAX_REQUEST_BYTES)throw new Error('Схема слишком большая для сохранения');
 return {title:data.title,diagram};
}
