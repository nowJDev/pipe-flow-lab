// 알고리즘 해설의 대입 과정에서 필드와 작업에 맞는 숫자만 쓰는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { substitutions } from '../src/guide/values.js';
import { resolveConditions, toMs } from '../src/simulation/flow/conditions.js';

test('배관의 끝, 범위, 시간과 조회값을 구분한다', () => {
  const pipe = { field:'temperature', source:{u:.25}, lengthM:3, simulationTimeS:2,
    settings:{mode:'full',rate:2,reach:.8}, probe:{u:.5,v:0,value:45} };
  let result = substitutions({pipe});
  assert.equal(result.range.value,.75);
  assert.ok(Math.abs(result.right.value-1.8)<1e-9);
  assert.equal(result.progress.value,50);
  assert.equal(result.probe.value,45);
  pipe.source.u=1;
  assert.equal(substitutions({pipe}).right.value,0);
  pipe.settings.mode='local';
  assert.equal(substitutions({pipe}).rate.value,60);
  pipe.field='pressureDemo';
  assert.equal(substitutions({pipe}).rate.value,10);
});

test('초안과 결측은 기존 압력차와 하중을 재사용하지 않는다', () => {
  const c = resolveConditions({mode:'physical',speedMs:toMs(.144,'km/h'),lengthM:.01,
    areaM2:Math.PI/4e4,momentLengthM:.01,temperatureC:20,densityKgM3:1.2});
  const flow = {appliedConditions:c,cp:-.5,loads:{state:'stable',coefficients:{Cd:2.92609},dimensional:{dragN:2.20622e-7}}};
  const v = substitutions({flow});
  assert.ok(Math.abs(v.re.value-26.46)<.01);
  assert.ok(Math.abs(v.delta.value+.00048)<1e-12);
  assert.equal(v.drag.value,2.20622e-7);
  assert.equal(substitutions({flow:{...flow,cp:null}}).delta.value,null);
  const draft = {dirty:true,conditions:c};
  assert.equal(substitutions({flow,draft}).drag,undefined);
  assert.equal(substitutions({flow,draft}).delta,undefined);
  assert.equal(substitutions({flow,draft:{dirty:true,partial:c,error:'범위 초과'}}).re.status,'적용 전');
  assert.equal(substitutions({flow:{...flow,appliedConditions:resolveConditions()}}).drag,undefined);
});
