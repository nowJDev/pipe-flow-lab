// 물리 전수와 독립인 기구학 검사가 수량 이월과 제한 조건을 구분하는지 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRoute} from '../scripts/check-liquid-routes.mjs';

test('정방향과 역방향에서 동일한 4 mm 예산을 쓰고 실제 이동 경로로 복귀한다',()=>{
  for(const from of [0,1]){
    const row=checkRoute('glass','spiral',from,.5);
    assert.equal(row.from,from);
    assert.equal(row.mm,4);
    assert.equal(row.remainder,.052);
    assert.equal(row.required,7);
    assert.equal(row.status,'returned');
    assert.ok(row.seconds>0&&row.seconds<=9);
    assert.ok(row.inletHit&&row.probes>0);
    assert.equal(row.received,undefined);
  }
});
test('밀폐 용기와 자가 배수는 일반 경로의 성공 건수에 넣지 않는다',()=>{
  assert.equal(checkRoute('glass','hourglass',1,1).status,'sealed');
  assert.equal(checkRoute('funnel','glass',0,10).status,'drain');
});
