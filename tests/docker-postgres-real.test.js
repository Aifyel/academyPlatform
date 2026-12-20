import test from 'node:test';
import assert from 'node:assert/strict';
import {createDockerPostgres} from '../server/docker-postgres.js';
// Opt in only on a machine with a trusted local Docker daemon and preloaded postgres:17.
test('real Docker PostgreSQL: transactions, archive and restore', {skip:process.env.ACADEMY_DOCKER_INTEGRATION!=='1',timeout:240000},async()=>{
 const lab=createDockerPostgres();let token;
 try{
  const available=await lab.status();assert.equal(available.body.available,true,available.body.message||'postgres:17 is required');
  let start=await lab.start(true);assert.equal(start.status,201,JSON.stringify(start.body));token=start.body.session;
  const run=(slot,query)=>lab.query(token,slot,query);
  assert.equal((await run('A','CREATE TABLE items (id integer PRIMARY KEY)')).status,200);
  assert.equal((await run('A','BEGIN')).status,200);assert.equal((await run('A','INSERT INTO items VALUES (1)')).status,200);
  let count=await run('B','SELECT count(*)::integer FROM items');assert.deepEqual(count.body.sets[0].rows,[[0]]);
  assert.equal((await run('A','COMMIT')).status,200);count=await run('B','SELECT count(*)::integer FROM items');assert.deepEqual(count.body.sets[0].rows,[[1]]);
  const archive=await lab.archive(token);assert.equal(archive.status,200,JSON.stringify(archive.body));assert.ok(archive.archive.subarray(0,5).equals(Buffer.from('PGDMP')));
  assert.equal((await lab.stop(token)).status,200);token=null;
  start=await lab.start(true);assert.equal(start.status,201,JSON.stringify(start.body));token=start.body.session;
  const restore=await lab.restore(token,archive.archive,true);assert.equal(restore.status,200,JSON.stringify(restore.body));
  count=await run('A','SELECT id FROM items');assert.deepEqual(count.body.sets[0].rows,[[1]]);
 }finally{if(token)await lab.stop(token);await lab.close()}
});
