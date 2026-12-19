// 액체 유동 40단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {planNeighbors,location} from '../src/simulation/liquid/gpu/neighbors.js';
test('8개 바인딩 내 버퍼 패킹과 장치별 크기 제한을 검사한다',()=>{
  const limits={maxStorageBuffersPerShaderStage:8,maxStorageBufferBindingSize:3e6,maxBufferSize:8e6};
  assert.deepEqual(planNeighbors(5000,limits).bytes,3040004);
  assert.equal(planNeighbors(5000,{...limits,maxStorageBufferBindingSize:2e6}).listed,false);
  assert.throws(()=>planNeighbors(5000,{...limits,maxStorageBuffersPerShaderStage:7}));
  assert.throws(()=>planNeighbors(2**32,limits));
  for(const row of [true,false])assert.equal(location(4999,95,5000,row),509999);
  assert.throws(()=>location(5000,0,5000));
});
