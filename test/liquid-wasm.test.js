// 액체 유동 29단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {available,layout,dispatch} from '../src/simulation/liquid/wasm/pool.js';
test('공유 불가와 메모리 한도, 응답 지연',()=>{
  assert.equal(available({}),false);
  assert.throws(()=>layout(-1));
  assert.throws(()=>layout(2**24));
  const shared=new Int32Array(new SharedArrayBuffer(64));
  shared[1]=1;
  assert.throws(()=>dispatch(shared,2,1,4,1),/시간/);
});
