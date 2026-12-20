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
    edition:'synthetic-v1',geometryVersion:r.reference.edition,axes:r.reference.axes,redistribution:'local-only',
    openedAt:'2026-01-02T00:00:00Z',
    split:'validation',calibration:['other'],conditions:{densityKgM3:1.2,muPaS:1.8e-5,speedMs:40,
      lengthM:1.044,areaM2:.389*.288,turbulenceIntensity:.01,turbulenceLengthM:.01,groundMs:0,
      wheelRadS:0,transition:'fully-turbulent',wall:'resolved',yawDeg:0,pressurePa:0},
    values:[{id:'Cd',unit:'1',value:.3,uncertainty:.003,tolerance:.01,budget:.002},
      {id:'Cp',unit:'1',point:r.geometry.probes[2],value:-.2,uncertainty:.003,tolerance:.01,budget:.002}]};
  input.registration={frozenAt:'2026-01-01T00:00:00Z',samples:input.values.map(({id,point,unit,budget,tolerance})=>
    ({id,point,unit,budget,tolerance}))};
  const measured={geometryId:input.geometryId,geometryVersion:input.geometryVersion,axes:input.axes,
    conditions:input.conditions,values:structuredClone(input.values),meshId:'fine',
    yPlus:[.1,.4,.8],gridChange:.001,numericalStatus:'pass',
    coarse:{meshId:'coarse',values:structuredClone(input.values)}};
  const history=Array.from({length:10},(_,i)=>({step:i+1,relative:{momentum:0,continuity:0,k:0,omega:0},
    Cd:.3,Cl:0,imbalance:0,stable:true}));
  const series=['a','b','c'].map((meshId,i)=>({...structuredClone(measured),history,meshId,cellCount:i+1,supports:4}));
  const compare=()=>cases.compareExperimentSeries(r,{...input,kind:'synthetic'},series);
  assert.equal(compare().status,'pass');
  assert.equal(compare().physicalStatus,'incomparable');
  series[1].meshId='a';
  assert.equal(compare().status,'incomparable');
  series[1].meshId='b';
  series[1].supports=3;
  assert.equal(compare().status,'incomparable');
  series[1].supports=4;
  series[1].history=history.slice(1);
  assert.equal(compare().status,'incomparable');
  const trial=()=>cases.compareExperiment(r,input,measured);
  assert.equal(trial().status,'pass');
  for(const change of [
    (x,y)=>{x.conditions.alphaDeg=y.conditions.alphaDeg=25;},
    (x,y)=>{for(const list of [x.values,x.registration.samples,y.values,y.coarse.values])list[1].point=[999,999,999];},
    (x,y)=>x.geometryVersion='other',(x,y)=>y.axes='unknown',(x,y)=>delete x.edition,
    (x,y)=>delete x.redistribution,(x,y)=>x.source='http://',(x,y)=>x.calibration=[' TEST '],
    (x,y)=>x.registration.frozenAt=x.openedAt,(x,y)=>x.values[0].tolerance=.5,
    (x,y)=>x.registration.samples.pop(),(x,y)=>y.values.push(y.values[1]),
    (x,y)=>{x.values.push(x.values[1]);y.values.push(y.values[1]);},
    (x,y)=>y.coarse.meshId=y.meshId,(x,y)=>delete y.coarse,(x,y)=>y.coarse.values[0].value+=.01,
    (x,y)=>y.gridChange=.003,(x,y)=>x.values[1].uncertainty=.009,(x,y)=>y.yPlus=[1.1],
    (x,y)=>y.conditions.pressurePa=2
  ]){
    const x=structuredClone(input),y=structuredClone(measured);
    change(x,y);
    assert.equal(cases.compareExperiment(r,x,y).status,'incomparable',String(change));
  }
  measured.values[1].value=.2;
  measured.coarse.values[1].value=.2;
  assert.equal(trial().status,'fail');
  measured.coarse.values=structuredClone(input.values);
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

test('TMR의 단면 양력과 상하 압력 비교는 실제 시위 좌표와 조건을 확인한다',()=>{
  const r=checkReference('naca0012',buildReference('naca0012'));
  const common={geometryId:r.reference.geometryId,geometryVersion:r.reference.edition,axes:r.reference.axes,
    conditions:{densityKgM3:1,nuM2S:1e-5,speedMs:60,lengthM:1,areaM2:1,turbulenceIntensity:.01,
      turbulenceLengthM:.01,groundMs:0,wheelRadS:0,transition:'fully-turbulent',wall:'resolved',
      yawDeg:0,pressurePa:0,alphaDeg:0,mach:.15,farfieldOverC:500}};
  const samples=[{id:'Cl'},...r.geometry.probes.slice(0,2).map(point=>({id:'Cp',point}))]
    .map(v=>({...v,unit:'1',budget:.002,tolerance:.01}));
  const x={...common,source:'https://example.org/naca',edition:'mock-1',dataset:'synthetic',calibration:[],
    split:'validation',openedAt:'2026-01-03T00:00:00Z',redistribution:'local-only',
    registration:{samples,frozenAt:'2026-01-01T00:00:00Z'},
    values:samples.map(v=>({...v,value:0,uncertainty:.003}))};
  const y={...common,numericalStatus:'pass',yPlus:[.5],gridChange:.001,meshId:'fine',
    coarse:{meshId:'coarse',values:structuredClone(x.values)},values:structuredClone(x.values)};
  y.values[0].value=y.coarse.values[0].value=.005;
  const trial=()=>cases.compareExperiment(r,x,y);
  assert.equal(trial().status,'pass');
  assert.equal(trial().metrics[0].totalError,.01);
  y.values[0].value=.00500000001;
  assert.equal(trial().status,'fail');
  for(const edit of [{farfieldOverC:20},{alphaDeg:1},{mach:.3},{reD:42},{transition:'natural'}]){
    const conditions={...common.conditions,...edit};
    assert.equal(cases.compareExperiment(r,{...x,conditions},{...y,conditions}).status,'incomparable');
  }
  for(const values of [x.registration.samples,x.values,y.values,y.coarse.values])values.pop();
  assert.equal(trial().status,'incomparable');
});
test('표면 압력과 벽 전단으로 계산한 힘의 축과 부호를 보존한다',()=>{
  const face={areaM2:2,normal:[-1,0,0],pressurePa:8,shearPa:[0,-1,0]};
  const c={dynamicPressurePa:4,areaM2:2,dragAxis:[1,0,0],liftAxis:[0,1,0]};
  const r=loads.integrateTraction([face],c);
  assert.equal(r.Cd,2);
  assert.equal(r.Cl,-.25);
  assert.throws(()=>loads.integrateTraction([face],{...c,liftAxis:[1,0,0]}));
});

test('실제 격자의 하중 벽에서 등록 탐침만 추출하고 다른 좌표를 거절한다',()=>{
  const check=checkReference('ahmed25',buildReference('ahmed25'));
  const samples=[{id:'Cd',unit:'1'},{id:'Cp',unit:'1',point:check.geometry.probes[0]}];
  const result={cells:[{p:3}],faces:[{load:true,center:samples[1].point,owner:0}],
    conditions:{pressurePa:1,dynamicPressurePa:4},loads:{Cd:.3},geometryId:check.reference.geometryId};
  const row=cases.probeSolution(check,samples,result);
  assert.equal(row.values[1].value,.5);
  result.faces[0].center=check.geometry.probes[1];
  assert.throws(()=>cases.probeSolution(check,samples,result));
});
