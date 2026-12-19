// 수치 비교의 허용 경계와 공간 수렴을 주장할 수 없는 경우를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareMetric, gridConvergence, verdict } from '../src/simulation/flow/validation.js';

test('허용 경계, 결측과 조건 불일치',()=>{
  const rule={id:'Cl',unit:'1',reference:0,tolerance:.002,errorKind:'absolute'};
  const a=compareMetric(-.002,rule);
  assert.equal(a.status,'pass');
  for(const v of [null,undefined,NaN,Infinity,.003]) assert.equal(compareMetric(v,rule).status,'fail');
  assert.equal(compareMetric(0,rule,'Pa').status,'incomparable');
  assert.equal(compareMetric(0,{...rule,errorKind:'relative'}).status,'incomparable');
  assert.equal(verdict([a],{converged:false}),'fail');
  assert.equal(verdict([a],{matched:false}),'incomparable');
  assert.equal(verdict([]),'fail');
});
test('세 격자의 관측 차수와 GCI',()=>{
  const r=gridConvergence(1.01,1.04,1.16,2);
  assert.ok(Math.abs(r.p-2)<1e-9);
  assert.ok(Math.abs(r.extrapolated-1)<1e-9);
  assert.ok(Math.abs(r.fine-.012376)<1e-6);
  for(const args of [[1,2,1],[1,1,1],[1,2,null],[0,1,3],[1,2,5,2,{local:true}],[1,2,5,2,{spread:1}]])
    assert.equal(gridConvergence(...args).fine,null);
});
test('45° 자동차의 미러 교점 누락이 다른 격자 표본을 지우지 않는다',async()=>{
  const { compareDepths }=await import('../scripts/compare-parts.js');
  const rows=await compareDepths('car',45,[16,32],async depth=>{
    if(depth===16) return {reason:'미러 교점 누락'};
    return {loads:{state:'stable',coefficients:{Cd:1,Cl:0,Cm:0}},links:{mirror:5},cp:[.2],wake:[[1]]};
  });
  assert.equal(rows[0].stable,false);
  assert.match(rows[0].reason,/미러/);
  assert.equal(rows[0].delta,undefined);
  assert.equal(rows[1].delta.Cd,0);
  assert.equal(rows[1].pressure.count,1);
});
test('CPU와 GPU의 계수 비교는 같은 시각과 같은 격자가 필요하다',async()=>{
  const { compareBackends }=await import('../scripts/validate-flow.js');
  const sample={d:8,steps:1600,angle:270,converged:true,loads:{coefficients:{Cd:2,Cl:0,Cs:0,Cm:.01}}};
  const a=compareBackends('구체',sample,sample);
  assert.equal(verdict(a),'pass');
  for(const change of [{steps:1500},{d:12},{angle:90}])
    assert.equal(verdict(compareBackends('구체',sample,{...sample,...change})),'incomparable');
  assert.equal(verdict(compareBackends('구체',sample,{...sample,converged:false})),'fail');
});
