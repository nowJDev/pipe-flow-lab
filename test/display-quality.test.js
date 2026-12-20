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

test('15 Hz 계산 대기는 표시 품질을 내리지 않고 연속 그리기만 측정한다',()=>{
  const windows=[],monitor=observeFrames(p95=>windows.push({p95}));
  const frame=(cause,t,options={})=>monitor.frame({cause,requestedAt:t-3,presentedAt:t,active:true,locked:false,...options});
  for(let i=0;i<180;i++)frame('sample',1000*i/15,{sampleId:i});
  assert.deepEqual(windows,[]);
  for(let i=0;i<=118;i++){
    frame('lines',12000+i*34);
    if(i%2===0)frame('sample',12001+i*34,{sampleId:i+180});
  }
  assert.deepEqual(windows,series(34,34));
  assert.equal(nextLevel(windows,2).level,1);
  monitor.reset();windows.length=0;
  for(let i=0;i<=400;i++)frame('camera',20000+i*25);
  assert.equal(nextLevel(windows,1).level,2);
  windows.length=0;
  for(const options of [{locked:true},{active:false},{presentedAt:NaN},{requestedAt:Infinity}]){
    for(let i=0;i<=200;i++)frame('camera',32000+i*25,options);
  }
  assert.deepEqual(windows,[]);
});

test('같은 계산 표본을 다시 그려도 새 표본 간격에는 한 번만 반영한다',()=>{
  const samples=[],windows=[];
  const monitor=observeFrames(p95=>windows.push(p95),{onSamples:p95=>samples.push(p95)});
  for(let i=0;i<=40;i++){
    for(const delay of [0,25]){
      const t=i*50+delay;
      monitor.frame({cause:'sample',requestedAt:t,presentedAt:t+10,active:true,sampleId:i});
    }
  }
  assert.deepEqual(samples,[50]);
  assert.deepEqual(windows,[]);
});
