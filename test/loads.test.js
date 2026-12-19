// 벽 운동량의 부호, 시간 평균, 축과 SI 환산을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wallImpulse, summarizeLoads, loadMonitor, loadPlan } from '../src/simulation/flow/loads.js';
import { resolveConditions } from '../src/simulation/flow/conditions.js';
import { domain } from '../src/simulation/flow/domain.js';
import { lattice } from '../src/simulation/flow/lbm.js';
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,x+' != '+y);
const demo={requestLoads:true,areaOverD2:1,momentLengthOverD:1};
test('단일 링크, 합성 하중과 축 반전',()=>{
  assert.deepEqual(wallImpulse(.12,.08,[1,0,0]),[.2,0,0]);
  for(const angle of [90,270]){
    const c=resolveConditions(demo,[8],angle);
    const {coefficients:v,dimensional:w}=summarizeLoads([.25,-.1,0,0,0,.05],{...c,dynamicPressurePa:240,areaM2:2,momentLengthM:1,speedMs:20});
    close(v.Cm,angle===270?.05:-.05);
    close(w.dragN,120); close(w.liftN,-48); close(w.momentNm[2],24); close(w.CdA,.5); close(w.dragPowerW,2400);
  }
});
test('정지 상쇄와 모멘트 기준점 이동',()=>{
  const g=domain('sphere',270,4);
  const run=y=>{
    const plan=loadPlan(g,[0,y,0]);
    const f=new Float32Array(19*g.size).fill(.1);
    plan.add(f);
    for(const v of plan.take()) close(v,0);
    f[plan.data[0]]+=.1;
    plan.add(f);
    return plan.take();
  };
  const a=run(0),b=run(1);
  close(b[5],a[5]+a[0]); close(b[3],a[3]-a[2]);
  g.active=new Uint8Array(g.size);
  assert.equal(loadPlan(g,[0,0,0]).data.length,0);
});
test('가속 제외, 하위 두 스텝 시간 평균, 재조회 제외, 유동 수렴 분리',()=>{
  const conditions=resolveConditions(demo,[8,16]);
  const m=loadMonitor({conditions,D:8,ramp:3,period:2});
  const raw=[.065**2*16**2*2,0,0,0,0,0];
  for(const t of [2,4,6,8,8]) assert.equal(m.record(t,raw,true).state,'collecting');
  assert.equal(m.record(10,raw,false).state,'preview');
  const result=m.record(12,raw,true);
  assert.equal(result.state,'stable'); close(result.coefficients.Cd,1); assert.equal(result.samples,6);
  assert.equal(result.dimensional,undefined);
  const sim=lattice(domain('sphere',270,4),{ramp:0,conditions:resolveConditions(demo,[4])});
  sim.step(); assert.ok(sim.takeLoads()[0]>0); assert.equal(sim.takeLoads()[0],0);
});
