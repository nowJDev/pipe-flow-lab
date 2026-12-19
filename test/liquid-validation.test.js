// 정확도 검증과 해설의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {theory,valid} from '../src/simulation/liquid/validation.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
test('첫 유출 기준은 원통의 폭과 잔량에 의존한다',()=>{
 assert.ok(Math.abs(theory(vessel('glass'),150)-26.4439)<.001);
 assert.ok(Math.abs(theory(vessel('tall'),150)-49.6944)<.001);
 assert.equal(theory(vessel('glass'),0),null);
 assert.equal(valid(4,3),false);
});
