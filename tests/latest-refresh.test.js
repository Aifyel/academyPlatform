import test from 'node:test';
import assert from 'node:assert/strict';
import {createLatestRefresh} from '../src/latestRefresh.js';
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}};
test('newest refresh wins when requests complete out of order',async()=>{
 const requests=[deferred(),deferred()],applied=[];let i=0;const refresh=createLatestRefresh(()=>requests[i++].promise,x=>applied.push(x));
 const a=refresh(),b=refresh();requests[0].resolve('old');requests[1].resolve('new');assert.deepEqual(await Promise.all([a,b]),['new','new']);assert.deepEqual(applied,['new']);
});
test('older requests propagate a newer refresh failure instead of reporting stale success',async()=>{
 const requests=[deferred(),deferred()],applied=[];let i=0;const refresh=createLatestRefresh(()=>requests[i++].promise,x=>applied.push(x));
 const a=refresh(),b=refresh(),results=Promise.allSettled([a,b]);requests[0].resolve('old');requests[1].reject(new Error('offline'));assert.deepEqual((await results).map(x=>x.status),['rejected','rejected']);assert.deepEqual(applied,[]);
});
