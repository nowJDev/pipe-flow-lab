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
