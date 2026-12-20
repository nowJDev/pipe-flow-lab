// 브라우저 급수·따르기의 시각 경계, 복귀 판정, 조합 수와 기록 재개를 검사한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pairs,scenario,aggregate,summarize,compare,readRecords,qualify} from '../scripts/cup-speed.mjs';

test('28종 방향별 조합과 일반 수납·밀폐·자연 배출·통과를 구분한다',()=>{
  assert.equal(new Set(pairs).size,784);
  const counts={};
  for(const pair of pairs){
    const k=scenario(pair);
    counts[k]=(counts[k]??0)+1;
  }
  assert.deepEqual(counts,{store:676,sealed:55,empty:27,through:26});
});
const sample=(ms,t,ml,active=null)=>({approved:ms,received:ms+5,time:t,created:ml,n:ml*8,backend:'CPU',
  active,totals:{a:ml,b:0,leaks:0,residual:0},ms:4});
test('마감 후 생성량을 배제하고 늦게 수신한 승인량과 화면 관측값을 분리한다',()=>{
  const samples=[sample(100,1,0),sample(150,1.05,2.5),sample(3100,4,150),sample(3101,4.001,150.125)];
  const r=aggregate(samples,100,3000,'supply');
  assert.equal(r.ml,150);
  assert.equal(r.visibleMl,2.5);
  assert.equal(r.rate,50);
  assert.equal(r.safe,true);
});
test('동작 시작 전 상태를 복귀로 세지 않고 복귀 후의 시간도 제외한다',()=>{
  const rows=[sample(100,2,20),sample(120,2.01,20),sample(140,2.02,20,0),sample(2100,3,20),sample(5100,6,20)];
  const r=aggregate(rows,100,6000,'transfer');
  assert.equal(r.elapsedMs,2000);
  assert.equal(r.pace,.5);
  assert.equal(r.returnMs,2000);
  assert.equal(r.firstBMs,null);
  const t=aggregate(rows,100,1500,'transfer');
  assert.equal(t.returnMs,null);
  assert.equal(t.elapsedMs,1500);
});
test('빈 자료, 계산 장치 변경, 수지 오류를 통과로 처리하지 않는다',()=>{
  assert.throws(()=>aggregate([],0,1000,'supply'));
  const a=sample(0,2,0),b=sample(5,2.005,1);
  b.totals.leaks=1;
  assert.equal(aggregate([a,b],0,100,'supply').safe,false);
  b.totals.leaks=0;b.backend='WebGPU 상주';
  assert.equal(aggregate([a,b],0,100,'supply').safe,false);
});
test('누락·중복·오류와 5회 동량 비교의 속도 회귀를 구별한다',()=>{
  const row={key:'a',status:'ok',supply:{rate:50},transfer:{startMl:20,pace:1,returnMs:4500}};
  assert.equal(summarize([row],['a','b']).missing,1);
  assert.equal(summarize([{...row,status:'failure'}],['a']).failed,1);
  assert.throws(()=>readRecords([row,row].map(r=>JSON.stringify(r)).join('\n')));
  const slow={...row,supply:{rate:44}};
  assert.equal(compare([row],[slow]).status,'repeat');
  assert.equal(compare(Array(5).fill(row),Array(5).fill(slow)).status,'regression');
  assert.equal(compare([row],[{...row,transfer:{...row.transfer,startMl:10}}]).status,'unmatched');
  assert.equal(compare([row],[{...row,transfer:{...row.transfer,returnMs:null}}]).status,'unmatched');
});
test('엄격 급수 판정은 실제 표시 프레임이 있고 같은 회차에 수량과 지연이 맞아야 한다',()=>{
  const before=sample(0,0,0),after=sample(6000,6,300);
  const frames=Array.from({length:240},(_,i)=>({step:i+1,completedAtMs:(i+1)*25}));
  assert.equal(aggregate([before,after],0,6000,'supply',frames).strict,true);
  assert.equal(aggregate([before,after],0,6000,'supply').strict,null);
  assert.equal(aggregate([before,{...after,time:5.87}],0,6000,'supply',frames).strict,false);
  assert.equal(aggregate([before,{...after,block:'막힘'}],0,6000,'supply',frames).strict,false);
});
test('불완전한 복귀 자세는 이송 성공으로 기록하지 않는다',()=>{
  const before={...sample(1,0,20),pose:[0,0,0,0,0,0]};
  const moving={...sample(100,0.09,20,0),pose:[0,.1,0,0,0,1]};
  const done={...sample(3000,2.99,20),pose:[0,.1,0,0,0,0]};
  assert.equal(aggregate([before,moving,done],10,4000,'transfer').home,false);
  done.pose=before.pose;
  assert.equal(aggregate([before,moving,done],10,4000,'transfer').home,true);
});
test('엄격 급수 5회 중 3회가 통과해도 안전 오류가 있으면 보류한다',()=>{
  const ok={status:'ok',supply:{strict:true,safe:true}},miss={status:'miss',supply:{strict:false,safe:true}};
  assert.equal(qualify([ok,ok,miss,ok,miss]).qualified,true);
  assert.equal(qualify([ok,ok,miss,miss,miss]).qualified,false);
  assert.equal(qualify([ok,ok,ok,ok,{...miss,supply:{strict:false,safe:false}}]).qualified,false);
  assert.equal(qualify([ok,ok,ok]).qualified,false);
});
test('비교할 시작 수량이나 장치 기록에 미확정 값이 있으면 판정을 유보한다',()=>{
  const row={status:'ok',supply:{rate:10},transfer:{pace:.3,returnMs:1000}};
  assert.equal(compare([row],[row]).status,'unmatched');
  assert.equal(compare([{status:'expected',supply:{rate:5}}],[row]).status,'unmatched');
});
