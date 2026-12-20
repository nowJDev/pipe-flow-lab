// 급수·이송·정착에서 시간 예산과 물리 이동 상한을 따로 적용한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stageBudget,stepLimit} from '../src/simulation/liquid/cup-pace.js';
const s={d:.0025,maxSpeed:0,g:9.81,rate:100,n:0,capacity:20000};
test('안정한 정착과 재급수는 같은 시간 예산에서 서로 다른 상한을 쓴다',()=>{
  assert.equal(stepLimit(s),4166);
  assert.ok(stepLimit({...s,pour:true})<=1257);
  assert.equal(stageBudget(s,480),480);
  assert.ok(stageBudget({...s,pour:true},32000)<=16*1257);
  assert.equal(stageBudget(s,0),0);
});
test('회전 벽과 물 속력 합으로 제한하고 너무 짧은 물리 스텝은 중단한다',()=>{
  const m={...s,action:{from:0},maxSpeed:1.5};
  assert.equal(stepLimit(m,1),250);
  assert.equal(stageBudget(m,8000,1),4000);
  assert.throws(()=>stepLimit({...s,maxSpeed:2000}),RangeError);
});
