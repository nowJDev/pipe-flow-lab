// 액체 유동 32단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {meshScan,meshBudget} from '../src/simulation/liquid/gpu/mesh.js';
test('빈 마지막 그룹, 직전 인자 지우기와 삼각형 예산',()=>{
 const args=new Uint32Array([12,1,0,0]);
 assert.deepEqual(meshScan([0,2,0,1],3,args),[0,0,2,2]);
 assert.equal(args[0],9);
 for(const n of [255,256,257]){
   const offset=meshScan(Array(n).fill(1),n-1,args);
   assert.equal(offset.at(-1),n-1);assert.equal(args[0],0);
 }
 meshScan([],4,args);assert.equal(args[0],0);
 assert.equal(meshBudget({maxBufferSize:500,maxStorageBufferBindingSize:500},64,100000),false);
});

test('세 해상도별 스캔 그룹, 그리기 메모리와 하드웨어 상한',()=>{
  const limits={maxBufferSize:1e7,maxStorageBufferBindingSize:1e7,maxComputeWorkgroupsPerDimension:4096,maxComputeInvocationsPerWorkgroup:256};
  for(const n of [32,64,96])assert.ok(meshBudget(limits,n,100000));
  assert.equal(meshBudget({...limits,maxComputeWorkgroupsPerDimension:1024},96,100000),false);
  assert.equal(meshBudget(limits,65,100000),false);
});
