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
