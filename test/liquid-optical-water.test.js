// 액체 유동 27단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as o from '../src/simulation/liquid/optics.js';
test('정면 반사와 채널별 흡광을 계산한다',()=>{
 const v=o.waterLight?.(1,0,[3,1,.5]);
 assert.ok(v?.f>.02&&v.f<.021);assert.deepEqual(v.t,[1,1,1]);
 const side=o.waterLight(0,.2,[3,1,.5]);assert.equal(side.f,1);assert.ok(side.t[0]<side.t[1]);
 assert.throws(()=>o.waterLight(1,0,[-1,0,0]));
});

test('물줄기의 장축은 이웃 좌표의 공분산으로 얻고 체적을 보존한다',()=>{
  const e=o.principalJet([[-1,-1,0],[-.5,-.5,0],[.5,.5,0],[1,1,0]],1);
  assert.ok(e.stretch>1&&e.stretch<=2.5);
  assert.ok(Math.abs(Math.abs(e.axis[0])-Math.SQRT1_2)<1e-4);
  assert.ok(Math.abs(e.long*e.short**2-.84**3)<1e-6);
  assert.equal(o.principalJet([[1,0,0]],1).stretch,1);
  assert.equal(o.principalJet([[-1,0,0],[1,0,0],[0,1,0],[0,-1,0]],1).stretch,1);
});
