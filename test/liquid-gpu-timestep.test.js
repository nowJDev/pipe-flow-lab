// 액체 유동 36단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {batchBudget} from '../src/simulation/liquid/gpu/batch.js';
test('복구 경계, 소수 눈금과 급수 시험의 남은 예산을 보존한다',()=>{
  assert.equal(batchBudget(.499877,.02),123);
  assert.equal(batchBudget(.7,.0000005),0);
  assert.equal(batchBudget(.7,.000001),1);
  assert.equal(batchBudget(.7,.05,.700002),2);
  assert.equal(batchBudget(1,.05),50000);
});
