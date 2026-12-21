import test from 'node:test';
import assert from 'node:assert/strict';
import {validDate,validatePlan} from '../server/daily-plans.js';
const catalog={lessons:[{id:'a',exercises:[{id:'x'}]},{id:'b'}]};
const item={id:'practice-a',kind:'practice',lesson:'a',minutes:15,done:false};
test('calendar dates, valid budgets and allowed lessons are enforced',()=>{
 assert.equal(validDate('2024-02-29'),true);assert.equal(validDate('2026-02-29'),false);assert.equal(validDate('2026-13-01'),false);
 assert.equal(validatePlan('2026-12-19',15,[item],catalog),null);
 assert.ok(validatePlan('2026-12-19',14,[item],catalog));assert.ok(validatePlan('2026-12-19',15,[{...item,lesson:'missing',id:'practice-missing'}],catalog));
 assert.ok(validatePlan('2026-12-19',15,[{...item,lesson:'b',id:'practice-b'}],catalog));assert.ok(validatePlan('2026-12-19',30,[item,item],catalog));
 assert.ok(validatePlan('2026-12-19',15,[{...item,done:1}],catalog));
});
