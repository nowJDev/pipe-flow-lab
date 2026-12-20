// 브라우저 전수 시험은 체적·정지·반복 조건을 각각 판정한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeMotion,summarize,compare,aggregate} from '../scripts/cup-speed.mjs';

const fill={safe:true,ml:100};
const t={safe:true,home:true,startMl:20,startB:1,simS:9,returnMs:9200,totals:{b:21}};
test('한 입자 도착·왕복 배수·낮은 수납률을 전량 이송으로 세지 않는다',()=>{
  const status=(b)=>gradeMotion('glass/beaker',fill,{...t,totals:{b}}).status;
  assert.equal(status(1.125),'partial');
  assert.equal(status(20.7),'partial');
  assert.equal(status(20.8),'ok');
  assert.equal(status(1),'failure');
  const through={...t,startDrain:1,totals:{b:20,flows:{'B.drain':{positive:23,negative:3}}}};
  assert.deepEqual(gradeMotion('glass/funnel',fill,through),{status:'partial',received:19,efficiency:.95});
});
test('실제 기한과 물리 기한을 분리하고 모의 시각의 반올림을 허용한다',()=>{
  const status=(diff)=>gradeMotion('glass/beaker',fill,{...t,...diff}).status;
  assert.equal(status({returnMs:null,simS:.23}),'cutoff');
  assert.equal(status({returnMs:null,simS:9-1e-9}),'late');
  assert.equal(status({simS:9+1e-9}),'ok');
  assert.equal(status({simS:9.01}),'late');
  assert.equal(status({startMl:0}),'failure');
  assert.equal(status({safe:false}),'failure');
});
test('중복 키·시작 물량 차이·미완료·반복 전 저하를 판정에서 분리한다',()=>{
  const x={key:'x',status:'ok',supply:{rate:10},transfer:{startMl:20,returnMs:5,pace:1}};
  assert.throws(()=>summarize([x,x],['x']));
  assert.throws(()=>summarize([x],['x','x']));
  assert.equal(compare([x],[{...x,transfer:{...x.transfer,startMl:20.032}}]).status,'unmatched');
  assert.equal(compare([x],[{...x,transfer:{...x.transfer,pace:0}}]).status,'unmatched');
  assert.equal(summarize([{...x,status:'cutoff'}],['x']).pending,1);
});
test('294 mL 최초 승인 시각과 3초 생성량에 기한 이후의 승인을 섞지 않는다',()=>{
  const sample=(ms,created)=>({received:ms,approved:ms,time:ms/1000,created,n:10,backend:'CPU',
    totals:{leaks:0,residual:0,a:created,b:0}});
  const r=aggregate([sample(0,0),sample(2999,149),sample(3001,150),sample(5890,294),sample(6020,301)],0,6000,'supply');
  assert.equal(r.first294Ms,5890);
  assert.equal(r.ml3s,149);
  assert.equal(r.ml,294);
  const change=aggregate([sample(0,0),{...sample(12,.5),backend:'WebGPU 상주'},
    {...sample(20,.5),reason:'장치 손실'}],0,30,'supply');
  assert.equal(change.safe,false);
  assert.deepEqual(change.switches.map(x=>x.stepMs),[12,20]);
  assert.equal(change.switches.at(-1).reason,'장치 손실');
});
test('장시간 급수의 294 mL 도달은 실제 6초 성적과 별도로 구분한다',()=>{
  const sample=(ms,created,time)=>({received:ms+1,approved:ms,time,created,n:10,backend:'CPU',
    totals:{leaks:0,residual:0,a:created,b:0}});
  const rows=[sample(-1,0,0),sample(3000,85,1.7),sample(6000,114,2.28),sample(17777,294,5.88),sample(18200,300,6)];
  const r=aggregate(rows,0,6000,'supply',[],18200);
  assert.equal(r.first294Ms,17777);
  assert.equal(r.ml,114);
  assert.equal(r.ml3s,85);
  assert.equal(r.simS,2.28);
  assert.deepEqual(r.sim6,{elapsedMs:18200,ml:300,simS:6});
  const short=aggregate(rows,0,6000,'supply',[],17000);
  assert.equal(short.first294Ms,null);
  assert.equal(short.sim6,null);
});
