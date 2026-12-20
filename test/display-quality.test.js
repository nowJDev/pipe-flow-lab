// 각 탭의 표시 성능 판정과 계산 지연·수동 설정의 경계를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextLevel, percentile95, observeFrames } from '../src/display-quality.js';

const series=(...times)=>times.map(p95=>({p95}));
test('느린 두 창과 여유 있는 다섯 창에서만 한 단계씩 조절한다',()=>{
  assert.equal(nextLevel(series(34,34),1).level,0);
  assert.equal(nextLevel(series(25,25,25,25,25),0).level,1);
  assert.equal(nextLevel(series(34,34),0).level,0);
  assert.equal(nextLevel(series(25,25,25,25,25),2).level,2);
  assert.equal(percentile95(Array.from({length:20},(_,i)=>20-i)),19);
  assert.equal(percentile95([]),null);
});
test('경계, 교대, 숨김으로 끊긴 이력과 측정 누락은 유지한다',()=>{
  for(const h of [[],[34],[34,20,34,20,34],[34,1000/30],[NaN,34],[Infinity,34],[20,20,0,20,20]]){
    assert.equal(nextLevel(series(...h),1).level,1);
  }
  assert.equal(nextLevel(series(40,40),2,{locked:true}).level,2);
});
test('계산 지연은 표시 하향 근거에서 제외하고 복구 시에는 진행률도 확인한다',()=>{
  const w={pace:.9,p95:42,displayBound:false};
  assert.equal(nextLevel([w,w],1).level,1);
  assert.equal(nextLevel(Array(5).fill({pace:.949,p95:25}),1).level,1);
  assert.equal(nextLevel(Array(5).fill({pace:.95,p95:25}),1).level,2);
});
test('탭 복귀와 긴 정지 구간 전후의 간격을 합치지 않는다',()=>{
  const windows=[],monitor=observeFrames(x=>windows.push(x));
  for(let t=0;t<=1900;t+=20)monitor.frame(t);
  monitor.reset();
  for(let t=2100;t<=3000;t+=20)monitor.frame(t);
  for(let t=6000;t<=7980;t+=20)monitor.frame(t);
  assert.deepEqual(windows,[]);
  monitor.frame(8000);
  assert.deepEqual(windows,[20]);
});
