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
