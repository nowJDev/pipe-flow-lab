// 액체 유동 37단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyBatch,sameBatch} from '../src/simulation/liquid/gpu/batch.js';
test('한 묶음 중간의 오류도 거부하고 예약 예산을 대조한다',()=>{
  for(const size of [1,4,8,16,32]){
    const rows=Array.from({length:size},()=>({us:100,flags:0,n:1,sum:1}));
    assert.equal(verifyBatch(rows,size*100),size*100);
    rows[Math.floor(size/2)].flags=2;
    assert.throws(()=>verifyBatch(rows,size*100));
  }
  assert.throws(()=>verifyBatch([{us:101,flags:0,n:1,sum:1}],100));
  assert.throws(()=>verifyBatch([{us:10,flags:0,n:1,sum:0}],100));
  const key={epoch:1,jobId:1,batchId:1,baseStep:0,throughSeq:0,configRevision:0};
  assert.ok(sameBatch(key,{...key}));assert.ok(!sameBatch(key,{...key,epoch:2}));
});

import {dispatchCount} from '../src/simulation/liquid/gpu/batch.js';
test('최근 승인 간격으로 빈 디스패치를 줄이고 한도와 복구 시점을 지킨다',()=>{
  assert.equal(dispatchCount(16,16000,4000),5);
  assert.equal(dispatchCount(16,16000,450),16);
  assert.equal(dispatchCount(16,1,0),1);
});

test('실패한 하위 스텝 직전까지 재제출할 개수를 알려 준다',()=>{
  const ok={us:700,flags:0,n:3,sum:3};
  const fail={...ok,flags:5,us:50};
  assert.throws(()=>verifyBatch([ok,ok,fail],1450),e=>e.prefix===2&&e.retryUs===50);
  assert.throws(()=>verifyBatch([fail],50),e=>e.prefix===0);
});
