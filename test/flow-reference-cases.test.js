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
