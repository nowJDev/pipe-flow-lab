// 액체 유동 41단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {correctionDecision} from '../src/simulation/liquid/pbf.js';
import {retryLimit} from '../src/simulation/liquid/gpu/batch.js';
test('급수 최소 2회와 압축·변위 한도, 재시도 소진',()=>{
  assert.equal(correctionDecision(1,.0001,.001,true),'continue');
  assert.equal(correctionDecision(2,.0001,.001,true),'accept');
  assert.equal(correctionDecision(2,.0005,.001,true),'continue');
  assert.equal(correctionDecision(4,.001,.051,true),'continue');
  assert.equal(correctionDecision(6,.03,.001,false),'retry');
  assert.equal(retryLimit(501,1),250);
  assert.equal(retryLimit(250,2),125);
  assert.throws(()=>retryLimit(125,3));
});
