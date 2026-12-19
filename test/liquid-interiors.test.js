// 액체 유동 interiors 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {vessel,capacity} from '../src/simulation/liquid/vessels.js';
import {contains} from '../src/simulation/liquid/boundaries.js';
import {experiment} from '../src/simulation/liquid/engine.js';
import {totals} from '../src/simulation/liquid/inventory.js';
import {reachable} from '../src/simulation/liquid/geometry/regions.js';
import {model} from '../src/simulation/liquid/geometry/compile.js';
test('고리 중심과 밀폐한 벌집, 구역별 재고',()=>{
 const c=vessel('ring');
 assert.equal(contains(c,0,.02,0),false);
 assert.ok(Math.abs(capacity(c)-245.04)<1);
 const hex=model('honeycomb');
 assert.equal(reachable(hex).size,7);
 assert.equal(reachable({...hex,ports:hex.ports.filter(p=>p.to==='outside')}).size,1);
 const s=experiment({d:.004,capacity:5000,fill:70,cups:[vessel('twin')]});
 const t=totals(s);
 assert.ok(t.zones['A.left']&&t.zones['A.right']);
 assert.ok(Math.abs(t.a-t.zones['A.left']-t.zones['A.right'])<1e-6);
});
