// 액체 유동 35단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {inletState,checkInlet} from '../src/simulation/liquid/gpu/batch.js';
test('정수 체적을 유지하고 첫 입자와 미공급량을 검증한다',()=>{
  const s={n:0,unit:.125,pour:true,rate:50,remainder:.12495};
  const w=inletState(s,1,[[0,0]]);
  assert.equal(w[21],124950000);
  assert.equal(w[19],50);
  assert.throws(()=>checkInlet(w[21],50000,0,0,0,w[20]));
  checkInlet(w[21],50000,1,0,0,w[20]);
  checkInlet(w[21],50000,0,125000000,0,w[20]);
  assert.equal(inletState({...s,pour:false},1,[])[19],0);
});
