import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,defaultInputs} from '../src/designMath.js';
import {validateDiagram} from '../server/designs.js';
test('capacity formulas distinguish decimal and binary units',()=>{const a=calculate({...defaultInputs,unit:'MB'}),b=calculate({...defaultInputs,unit:'MiB'});assert.equal(a.avg,10);assert.equal(a.peak,30);assert.equal(a.read,24);assert.equal(a.write,6);assert.ok(Math.abs(a.db-15.6)<1e-9);assert.equal(a.storage,1024);assert.equal(b.storage,1000000/1024);assert.equal(a.queue,3000);assert.equal(calculate({...defaultInputs,arrival:1,processing:2}).queue,0)});
test('capacity calculator rejects invalid inputs and graph rejects dangling edges',()=>{assert.equal(calculate({...defaultInputs,hitPercent:101}),null);assert.equal(calculate({...defaultInputs,requests:''}),null);assert.equal(calculate({...defaultInputs,peak:-1}),null);assert.ok(validateDiagram({nodes:[],edges:[{from:'a',to:'b'}]}));assert.equal(validateDiagram({nodes:[],edges:[],model:defaultInputs}),null)});

test('design JSON imports validate before creating a new draft',async()=>{
 const {parseDesignFile}=await import('../shared/design-files.js');
 const diagram={nodes:[{id:'n1',type:'Client',label:'Клиент',description:'',x:0,y:0},{id:'n2',type:'Go Service',label:'API',description:'',x:40,y:50}],edges:[{from:'n1',to:'n2'}],model:defaultInputs};
 assert.deepEqual(parseDesignFile(JSON.stringify({title:'Схема',diagram})),{title:'Схема',diagram});
 assert.deepEqual(parseDesignFile(JSON.stringify({title:'Старая',diagram:{nodes:[],edges:[]}})).diagram.model,defaultInputs);
 for(const invalid of ['{',JSON.stringify(null),JSON.stringify({title:'',diagram}),JSON.stringify({title:'X',diagram:{...diagram,edges:[{from:'n1',to:'missing'}]}})])assert.throws(()=>parseDesignFile(invalid));
 const big={title:'X',diagram:{...diagram,extra:'😀'.repeat(60000)}};assert.throws(()=>parseDesignFile(JSON.stringify(big)),/слишком большая/);
});
