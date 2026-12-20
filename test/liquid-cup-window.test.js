// 브라우저 전수 검사에서 실제 시각과 모의 시간 및 예외 조합을 구별한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {windowCase} from '../scripts/cup-window.js';
test('유리컵과 벌집 컵의 급수와 따르기를 서로 다른 초기량으로 독립 측정한다',()=>{
  let clock=0;
  const s=windowCase('glass','honeycomb',15,15,()=>++clock);
  assert.ok(s.ml>0&&s.supplyMs>=15);
  assert.ok(Math.abs(s.initial-20)<1e-8&&s.started&&s.elapsed>0&&s.transferMs>=15);
  assert.equal(s.residual,0);
});
test('밀폐 또는 자연 배출은 전량 이송 성공으로 세지 않는다',()=>{
  for(const [a,b] of [['hourglass','glass'],['funnel','beaker']]){
    let clock=0;
    const s=windowCase(a,b,5,5,()=>++clock);
    assert.ok(!s.started&&s.block);
    assert.equal(s.elapsed,null);
  }
});
