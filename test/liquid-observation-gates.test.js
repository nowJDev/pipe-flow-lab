// 급수 중간 실패와 압축 초과, 미계측 누수가 정상 기록으로 바뀌지 않는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {aggregate,gradeMotion} from '../scripts/cup-speed.mjs';
import {validateSupply} from '../src/simulation/liquid/qualification.js';

const sample=(ms,delta={})=>({received:ms,approved:ms,time:ms/1000,created:ms/20,backend:'CPU',compression:.01,
  totals:{a:ms/20,b:0,residual:0,leaks:0},...delta});
const transfer={safe:true,home:true,startMl:20,startB:0,simS:5,returnMs:5000,totals:{b:20}};
test('차단 또는 미공급 표본이 뒤의 정상 급수와 이송으로 가려지지 않는다',()=>{
  for(const delta of [{block:'노즐 막힘'},{supply:{requestedMl:100,createdMl:1,unsentMl:99,remainderMl:0}},
    {supply:{requestedMl:1,createdMl:1,unsentMl:0,remainderMl:0,block:'막힘'}},{compression:.021}]){
    const r=aggregate([sample(0),sample(20,delta),sample(3000)],0,3000,'supply');
    assert.equal(r.safe,false);
    if(delta.compression)assert.equal(r.peakCompression,.021);
    else assert.ok(r.block);
    assert.equal(gradeMotion('glass/beaker',r,transfer).status,'failure');
  }
  assert.equal(gradeMotion('glass/beaker',{ml:1,safe:true,block:'막힘'},transfer).status,'failure');
});
test('일반 상주 속도 표본에는 무관통 확인을 기록하지 않는다',()=>{
  const speed=delta=>aggregate([sample(0,delta),sample(3000,delta)],0,3000,'supply');
  const gpu=speed({backend:'WebGPU 상주',resident:true});
  assert.equal(gpu.totals.leaks,null);
  assert.equal(gpu.leakMeasured,false);
  assert.equal(gpu.ml,150);
  assert.equal(gpu.peakCompression,.01);
  assert.equal(speed({}).leakMeasured,true);
  assert.equal(speed({}).totals.leaks,0);
  assert.equal(speed({backend:'WebGPU 상주',totals:{leaks:1,residual:0}}).safe,false);
});
test('급수 전수 관통 시험은 압축 2%를 포함하고 초과와 음수를 거부한다',()=>{
  const start={appliedAtMs:0,time:0,step:0,jobId:1,epoch:0};
  const check=compression=>validateSupply({kind:'sweep',mode:'realtime',mm:5,capacity:3000,jobId:1,start,
    approvals:[{...start,step:1,auditedSteps:1,approvedAtMs:500,time:.25,created:100,n:100,drained:0,
      initial:0,requestedMl:12.5,remainder:0,flags:0,compression,leaks:0}]});
  assert.equal(check(.02).pass,true);
  for(const x of [.0201,99,-.1,Infinity]){
    assert.equal(check(x).safe,false);
    assert.equal(check(x).pass,false);
  }
});
