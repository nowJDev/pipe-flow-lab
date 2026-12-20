// 공기 물성과 실제 선택한 레벨의 적용 한계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConditions, toMs } from '../src/simulation/flow/conditions.js';

const air={mode:'physical',lengthM:.01,speedMs:.04,temperatureC:20,densityKgM3:1.2,areaM2:Math.PI*.01**2/4,momentLengthM:.01};
test('물성·단위·격자 시간과 예제 호환성',()=>{
  const c=resolveConditions(air);
  assert.equal(toMs(36,'km/h'),10);
  assert.ok(Math.abs(c.nu-1.51187e-5)<1e-10);
  assert.ok(Math.abs(c.reD-26.46)<.01);
  assert.equal(c.levels[0].dtS,.065*.01/8/.04);
  assert.equal(resolveConditions().levels[0].tau,.5+3*.065*8/30);
});
test('입력 오류, 범위 양끝, 국소 격자 특이점',()=>{
  for(const speedMs of ['',0,-1,Infinity,NaN]) assert.throws(()=>resolveConditions({...air,speedMs}),{code:'conditions'});
  for(const temperatureC of [-273.15,' ']) assert.throws(()=>resolveConditions({...air,temperatureC}),{code:'conditions'});
  const at=re=>({...air,speedMs:re*resolveConditions(air).nu/.01});
  for(const re of [20,24.96,30]) assert.ok(resolveConditions(at(re),[64]));
  for(const re of [19.99,24.96,30.01]) assert.throws(()=>resolveConditions(at(re),[16,32,64]),{code:'unsupported'});
  assert.throws(()=>resolveConditions({...air,lengthM:4.5,speedMs:100/3.6}),{code:'unsupported'});
});

import * as conditions from '../src/simulation/flow/conditions.js';
test('별도 난류 경로는 SI 물성과 벽 조건을 요구하며 기존 저속 예제와 섞지 않는다',()=>{
  const input={lengthM:1,speedMs:2,densityKgM3:1.2,muPaS:.000018,areaM2:1,
    turbulenceIntensity:.01,turbulenceLengthM:.1,groundMs:0,wheelRadS:0,yawDeg:0,
    transition:'fully-turbulent',wall:'resolved'};
  const c=conditions.researchConditions(input);
  assert.equal(c.dynamicPressurePa,2.4);
  assert.equal(c.reD,2.4/.000018);
  assert.throws(()=>resolveConditions({...input,mode:'research'}));
  for(const edit of [{transition:null},{turbulenceLengthM:0},{wheelRadS:1},{groundMs:2},{wall:'unknown'},{speedMs:Infinity}])
    assert.throws(()=>conditions.researchConditions({...input,...edit}));
});
