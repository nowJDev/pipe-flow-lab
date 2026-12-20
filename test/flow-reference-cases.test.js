// 독립 자동차·익형 사례에서 치수·좌표와 실험 비교 가능 범위를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReference,checkReference} from '../src/simulation/flow/reference-cases.js';
import {runValidation} from '../scripts/validate-flow.js';

test('Ahmed 25°의 전면과 경사면 길이, 지지대를 실제 형상에서 측정한다',()=>{
  const shape=buildReference('ahmed25');
  const checked=checkReference('ahmed25',shape);
  assert.equal(checked.geometryStatus,'pass');
  assert.equal(checked.geometry.supports.length,4);
  assert.equal(checked.geometry.width,.389);
  assert.ok(Math.abs(checked.geometry.height-.288)<1e-14);
  assert.equal(checked.geometry.length,1.044);
  assert.ok(Math.abs(checked.geometry.slantDeg-25)<1e-10);
  shape.rings.at(-1)[2][1]+=.005;
  assert.equal(checkReference('ahmed25',shape).geometryStatus,'fail');
  assert.throws(()=>buildReference('car'));
});
test('TMR 뾰족한 뒷전과 양면 대칭, 시각화용 익형 대조',()=>{
  const shape=buildReference('naca0012');
  const checked=checkReference('naca0012',shape);
  assert.equal(checked.geometryStatus,'pass');
  assert.ok(Math.abs(checked.geometry.thickness-.118972076)<1e-7);
  assert.deepEqual(shape.upper.at(-1),[1,0]);
  shape.lower[70][1]+=.0001;
  assert.equal(checkReference('naca0012',shape).geometryStatus,'fail');
});
test('아직 재현할 수 없는 난류 조건을 물리 검증 성공으로 표시하지 않는다',async()=>{
  for(const result of await runValidation(['ahmed25','naca0012'],'cpu')){
    assert.equal(result.status,'incomparable');
    assert.equal(result.physicalStatus,'incomparable');
    assert.equal(result.geometryStatus,'pass');
    assert.equal(result.applied.backend,'cpu');
    assert.match(result.source,/^https:/);
    assert.ok(result.geometry.probes.length>1);
    assert.ok(result.metrics.every(m=>m.status==='pass'));
  }
  const [invalid]=await runValidation(['naca0012'],'cpu',undefined,{reference:{yawDeg:10}});
  assert.match(invalid.reason,/yawDeg/);
});

import * as cases from '../src/simulation/flow/reference-cases.js';
import * as loads from '../src/simulation/flow/loads.js';
test('실험은 형상·좌표·단위·오차 예산·독립 검증 조건이 모두 맞아야 한다',()=>{
  const r=checkReference('ahmed25',buildReference('ahmed25'));
  const input={geometryId:r.reference.geometryId,source:'https://example.org/reference',dataset:'test',
    split:'validation',calibration:['other'],conditions:{densityKgM3:1.2,muPaS:1.8e-5,speedMs:40,
      lengthM:1.044,areaM2:.389*.288,turbulenceIntensity:.01,turbulenceLengthM:.01,groundMs:0,
      wheelRadS:0,transition:'fully-turbulent',wall:'resolved',yawDeg:0},
    values:[{id:'Cd',unit:'1',value:.3,uncertainty:.003,tolerance:.01,budget:.002},
      {id:'Cp',unit:'1',point:[1,.2,0],value:-.2,uncertainty:.003,tolerance:.01,budget:.002}]};
  const measured={geometryId:input.geometryId,conditions:input.conditions,values:structuredClone(input.values),
    yPlus:[.1,.4,.8],gridChange:.001,numericalStatus:'pass'};
  const trial=()=>cases.compareExperiment(r,input,measured);
  assert.equal(trial().status,'pass');
  measured.values[1].value=.2;
  assert.equal(trial().status,'fail');
  measured.values[0].unit='Pa';
  assert.equal(trial().status,'incomparable');
  measured.values=structuredClone(input.values);
  measured.values[1].point[1]*=-1;
  assert.equal(trial().status,'incomparable');
  measured.values=structuredClone(input.values);
  input.calibration.push('test');
  assert.equal(trial().status,'incomparable');
  input.calibration=[];
  delete input.values[1].uncertainty;
  assert.equal(trial().status,'incomparable');
  assert.equal(cases.compareExperiment(r).status,'incomparable');
});
test('표면 압력과 벽 전단으로 계산한 힘의 축과 부호를 보존한다',()=>{
  const face={areaM2:2,normal:[-1,0,0],pressurePa:8,shearPa:[0,-1,0]};
  const c={dynamicPressurePa:4,areaM2:2,dragAxis:[1,0,0],liftAxis:[0,1,0]};
  const r=loads.integrateTraction([face],c);
  assert.equal(r.Cd,2);
  assert.equal(r.Cl,-.25);
  assert.throws(()=>loads.integrateTraction([face],{...c,liftAxis:[1,0,0]}));
});
