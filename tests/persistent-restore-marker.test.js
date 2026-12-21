import test from 'node:test';
import assert from 'node:assert/strict';
import {readPersistentRestoreMarker,markPersistentRestore,clearPersistentRestore,forgetPersistentRestore} from '../src/persistentRestoreMarker.js';

test('restore marker does not clear a newer operation and fails safely on unavailable storage',()=>{
 const old=globalThis.sessionStorage;let value=null;globalThis.sessionStorage={getItem:()=>value,setItem:(_key,v)=>{value=v},removeItem:()=>{value=null}};
 try{assert.equal(readPersistentRestoreMarker(),false);assert.equal(markPersistentRestore('older'),true);assert.equal(readPersistentRestoreMarker(),true);assert.equal(markPersistentRestore('newer'),true);assert.equal(clearPersistentRestore('older'),false);assert.equal(value,'newer');assert.equal(clearPersistentRestore('newer'),true);assert.equal(readPersistentRestoreMarker(),false);markPersistentRestore('pending');assert.equal(forgetPersistentRestore(),true);assert.equal(readPersistentRestoreMarker(),false);globalThis.sessionStorage={getItem(){throw Error()},setItem(){throw Error()},removeItem(){throw Error()}};assert.equal(readPersistentRestoreMarker(),true);assert.equal(markPersistentRestore('x'),false);assert.equal(clearPersistentRestore('x'),false);assert.equal(forgetPersistentRestore(),false)}finally{if(old===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=old}
});
