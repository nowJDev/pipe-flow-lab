// 장치 가중치 저장소가 밀도장과 무관하고 주소 변경·취소 시 폐기되는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as wall from '../src/simulation/flow/wall-pressure-gpu.js';

test('P67 승인 계수와 주소의 내용이 같을 때만 업로드를 건너뛰고 취소 시 반환한다',()=>{
  let writes=0,freed=0;
  const retain=wall.deviceWeights();
  const allocate=a=>{writes++;return {size:a.byteLength,destroy(){freed++;}};};
  const input=()=>[Uint32Array.of(0,2),Uint32Array.of(1,2),Float32Array.of(1.1,-.1)];
  const a=retain.get(0,input(),allocate,32);
  assert.equal(writes,3);
  assert.equal(retain.bytes,24);
  assert.equal(retain.get(0,input(),allocate,32),a);
  assert.equal(writes,3);
  const changed=input();
  changed[1][1]=3;
  assert.notEqual(retain.get(0,changed,allocate,32),a);
  assert.equal(freed,3);
  assert.equal(retain.get(1,input(),allocate,32),null);
  retain.clear();
  assert.equal(freed,6);
  assert.equal(retain.bytes,0);
  assert.throws(()=>retain.get(0,input(),a=>{if(a[0]===1)throw Error('cancelled');return allocate(a);},32));
  assert.equal(freed,7);
});
