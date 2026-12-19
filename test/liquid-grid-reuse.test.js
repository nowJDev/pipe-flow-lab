// 액체 유동 39단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {requiresGrid} from '../src/simulation/liquid/gpu/neighbors.js';
test('모집단 변경·누적 변위·일반 탐색은 격자를 무효화한다',()=>{
  const r={offset:.198,d:1,population:4,base:4,list:true};
  assert.equal(requiresGrid(r),false);
  for(const x of [{offset:.199},{offset:NaN},{population:5},{list:false}])assert.equal(requiresGrid({...r,...x}),true);
});
test('변위 한도를 넘어선 묶음은 매 반복 격자를 검사해 다시 계산한다',async()=>{
  const {verifyBatch}=await import('../src/simulation/liquid/gpu/batch.js');
  assert.throws(()=>verifyBatch([{flags:7,n:2,us:10,sum:2}],100),e=>e.rebuild===true);
  assert.throws(()=>verifyBatch([{flags:8,n:2,us:10,sum:2}],100),e=>e.extend===true);
});
