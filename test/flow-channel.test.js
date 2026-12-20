// 완전 발달 채널의 보존형 면 유량과 난류 벽 경계를 독립적으로 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {channel} from '../src/simulation/flow/channel.js';

test('층류 채널은 벽 전단과 압력 구동력이 일치하고 중심 속도 오차가 2차로 감소한다',()=>{
  const a=channel({cells:32,turbulent:false}),b=channel({cells:64,turbulent:false});
  for(const r of [a,b]){
    assert.ok(r.converged);
    assert.ok(Math.abs(r.wallShearPa-r.gradientPaM*r.halfHeightM)<1e-10);
    assert.ok(r.balance<1e-9);
  }
  assert.ok(Math.abs(a.velocityError/b.velocityError-4)<1e-6);
});
test('SST 채널은 두 난류 스칼라와 벽 첫 셀의 y⁺, 운동량 잔차를 보존한다',()=>{
  const r=channel({cells:128});
  assert.equal(r.converged,true);
  assert.ok(r.yPlus<1&&r.balance<1e-5);
  assert.ok(r.k.every(x=>x>0)&&r.omega.every(x=>x>0));
  assert.ok(r.nut.some(x=>x>r.nu));
  assert.ok(r.bulkMs<channel({cells:128,turbulent:false}).bulkMs);
  assert.equal(channel({cells:128,iterations:1}).converged,false);
  assert.throws(()=>channel({cells:1e6}));
});
import * as solver from '../src/simulation/flow/channel.js';
test('장치 없음과 미수렴 채널을 GPU 비교 통과로 처리하지 않는다',async()=>{
  assert.equal((await solver.verifyChannelGPU(null,channel())).status,'incomparable');
  assert.equal((await solver.verifyChannelGPU({},channel({iterations:1}))).status,'incomparable');
});

test('SSTm의 벽 주파수와 생성 제한은 3차원 및 채널 경로에서 같은 기준을 따른다',async()=>{
  const {sst,wallFrequency}=await import('../src/simulation/flow/sst.js');
  assert.ok(Math.abs(wallFrequency(.000015,.001)-12000)<1e-9);
  const r=sst(.5,2,.001,.000015,10000,0,0);
  assert.equal(r.nut,.25);
  assert.ok(Math.abs(r.pk-1.8)<1e-12);
  assert.ok(sst(.5,2,.001,.000015,10000,100,0).nut<r.nut);
  assert.throws(()=>sst(-1,2,.001,.000015,1,1,0));
});
