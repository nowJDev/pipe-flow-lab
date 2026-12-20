// 정밀 급수의 진단·보정·장치별 승인과 표시 지표를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {profiler} from '../src/simulation/liquid/gpu/profile.js';
import {verifyBatch} from '../src/simulation/liquid/gpu/batch.js';
import {correctionDecision} from '../src/simulation/liquid/pbf.js';
import {probeDecision} from '../src/simulation/liquid/gpu/probe.js';

test('P13 긴 계측에서 첫 입자 구간과 거절 당시의 행을 보존한다',()=>{
  const p=profiler(true);
  p.add({wait:2},100);
  for(let i=0;i<66000;i++)p.add({wait:5},4000);
  const report=p.report();
  assert.equal(report.byPopulation[0]?.wait?.count,1);
  assert.equal(report.wait.count,66001);
  assert.equal(report.timestamp,false);
  const w=new Uint32Array(128),f=new Float32Array(w.buffer);
  w[37]=6;f[36]=.020621;w[22]=84;
  assert.throws(()=>verifyBatch([{w,f,flags:5,n:1501,us:593}],1000),e=>
    e.failure?.cursor===84&&e.failure.iterations===6&&e.failure.compression>.02);
  p.reset();assert.deepEqual(p.report().byPopulation,{});
});
test('P14 오차가 감소하는 경우만 보정을 연장한다',()=>{
  assert.equal(correctionDecision(6,.020621,.01,true,1.26),'continue');
  assert.equal(correctionDecision(6,.020621,.01,true,1.01),'retry');
  assert.equal(correctionDecision(12,.023,.01,true,1.4),'continue');
  assert.equal(correctionDecision(16,.023,.01,true,1.4),'retry');
  assert.equal(correctionDecision(8,.019,.04,true,1.4),'accept');
});
test('P15 안전하면서 더 빠른 장치의 선택과 실시간 판정을 분리한다',()=>{
  const x={valid:true,births:1,delta:0,p95:38.13,cost:970,cpu:6000,ratio:1};
  assert.equal(probeDecision(x).useGpu,true);
  assert.equal(probeDecision(x).realtimeCandidate,false);
  for(const change of [{delta:2},{cost:7000},{valid:false},{ratio:NaN},{births:0}])
    assert.equal(probeDecision({...x,...change}).useGpu,false);
});

test('P16~17 정렬된 셀과 변위 경계, 이동과 생성에 따른 목록 갱신',async()=>{
  const n=await import('../src/simulation/liquid/gpu/neighbors.js');
  const points=[[-.1,0,0],[.1,0,0],[.8,0,0],[1,0,0]];
  assert.deepEqual(n.gridRows(points,.1,1),n.candidateRows(points,.1));
  assert.throws(()=>n.gridRows(Array.from({length:98},()=>[0,0,0]),.1,1),/한도/);
  const x={base:4,population:4,list:true,d:.1,offset:.0198};
  assert.equal(n.requiresGrid(x),false);
  for(const event of [{offset:.0199},{population:5},{moving:true},{rollback:true},{resized:true}])
    assert.equal(n.requiresGrid({...x,...event}),true);
});
test('P18 이전 세대, 하위 스텝 누락, 손실 중 승인 시도를 거부한다',async()=>{
  const {verifyCommit}=await import('../src/simulation/liquid/gpu/batch.js');
  const a={jobId:2,epoch:3,baseStep:2,batchId:4,size:3};
  assert.throws(()=>verifyCommit(a,{...a,epoch:4},2),/취소/);
  assert.throws(()=>verifyCommit(a,a,0),/승인/);
  assert.throws(()=>verifyCommit(a,a,4),/승인/);
  assert.equal(verifyCommit(a,a,2),4);
});
test('P19~20 기한 이후 승인과 보간 프레임을 제외하고 실제 처리량을 집계한다',async()=>{
  const {supplyTimeline}=await import('../src/simulation/liquid/qualification.js');
  const start={appliedAtMs:100},approvals=[{approvedAtMs:1100,created:100},
    {approvedAtMs:6100,created:4593},{approvedAtMs:6101,created:4594}];
  const t=supplyTimeline({start,approvals,mm:4});
  assert.deepEqual(t.cumulativeMl,[6.4,6.4,6.4,6.4,6.4,293.952]);
  assert.equal(t.first294Ms,6001);
  assert.equal(t.metDeadline,false);
});

test('실제 승인 통계는 입자 구간별 20건부터 제공한다',async()=>{
  const {batchHistory}=await import('../src/simulation/liquid/gpu/probe.js');
  const h=batchHistory();
  for(let i=0;i<19;i++)assert.equal(h.add(500,15,.01),null);
  assert.equal(h.add(1024,20,.02),null);
  assert.deepEqual(h.add(500,25,.01),{sampleCount:20,p95:15,ratio:1000/1500});
  h.reset();assert.equal(h.add(500,15,.01),null);
});

test('간접 제출의 하위 작업 수는 생성 후 실제 입자 수와 일치해야 한다',async()=>{
  const {decodeBatch}=await import('../src/simulation/liquid/gpu/batch.js');
  const row=new Uint32Array(128);
  row[0]=row[16]=65;row[18]=100;row[20]=64000000;
  row.set([1,1,1],80);
  const check=()=>decodeBatch(row.buffer,512,1,{n:65,capacity:100,remainder:0,indirect:true},100);
  assert.throws(check,/간접/);
  row[80]=2;
  assert.equal(check().used,100);
});
