import test from 'node:test';
import assert from 'node:assert/strict';
import {runSQL} from '../server/sql.js';

test('SQL bounds returned rows, columns and result payload',async()=>{
 const many=await runSQL('WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x WHERE n<205) SELECT n FROM x');assert.equal(many.ok,true);assert.equal(many.rows.length,200);assert.equal(many.truncationReason,'rows');
 const wide=await runSQL('SELECT '+Array.from({length:51},(_,i)=>`1 AS c${i}`).join(','));assert.equal(wide.ok,false);assert.match(wide.error,/столбцов/);
 const big=await runSQL("WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x WHERE n<200) SELECT printf('%04096d', n) FROM x");assert.equal(big.ok,true);assert.equal(big.truncationReason,'size');assert.ok(Buffer.byteLength(JSON.stringify(big))<270000);
 const largeCell=await runSQL("SELECT printf('%05000d', 1)");assert.equal(largeCell.cellsTruncated,true);assert.equal(largeCell.rows[0][0].length,4097);
});
test('cancellation terminates worker before permitting another query',async()=>{
 const controller=new AbortController();const pending=runSQL('WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x) SELECT max(n) FROM x',{signal:controller.signal});
 const concurrent=await runSQL('SELECT 1');assert.equal(concurrent.ok,false);assert.match(concurrent.error,/ещё выполняется/);controller.abort();assert.match((await pending).error,/отменён/);
 const next=await runSQL('SELECT 42 AS value');assert.equal(next.ok,true);assert.deepEqual(next.rows,[[42]]);
});
test('an aborted signal never occupies the SQL slot',async()=>{const controller=new AbortController();controller.abort();assert.match((await runSQL('SELECT 1',{signal:controller.signal})).error,/отменён/);assert.equal((await runSQL('SELECT 2')).ok,true)});

test('WITH cannot mutate the disposable database',async()=>{const result=await runSQL('WITH x AS (SELECT 1) DELETE FROM users WHERE id=1 RETURNING id');assert.equal(result.ok,false);assert.match(result.error,/readonly|read-only/i);assert.equal((await runSQL('SELECT count(*) FROM users')).rows[0][0],4)});

test('long-running SQL times out and releases its worker slot',async()=>{const result=await runSQL('WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x) SELECT max(n) FROM x');assert.equal(result.ok,false);assert.match(result.error,/время выполнения/);assert.equal((await runSQL('SELECT 1')).ok,true)});
