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

test('높이별 빈 행이 없어도 가로로 떨어진 물줄기와 벽 양쪽은 다른 성분이다',()=>{
 const mask=new Uint32Array([1,0,2,1,0,2,1,0,2]);
 assert.deepEqual(o.maskStats(mask,3),{components:2,empty:0,longest:0});
 assert.equal(o.maskStats(new Uint32Array([1,1,1,1]),2,[0,1,0,1]).components,2);
});

test('평면 메시 수위와 원통 환산 체적은 중앙 상면만 사용한다',()=>{
 const mesh={positions:[0,.03,0, .01,.03,0, 0,.03,.01, .039,.2,0, 0,.001,0],
   normals:[0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,-1,0]};
 const stats=o.levelStats(mesh,{x:0,y:0,z:0,R:.04},150);
 assert.ok(stats.rms<1e-10&&Math.abs(stats.volumeMl-150.79645)<1e-4);
 assert.ok(stats.relativeError<.01);
});
