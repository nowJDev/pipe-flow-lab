// 액체 유동 계측과 6초 급수 판정의 경계 조건을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {displayStats} from '../src/simulation/liquid/validation.js';
import {validateSupply,qualifySeries,qualify} from '../src/simulation/liquid/qualification.js';

test('새로 완료된 프레임과 두 끝의 공백만 센다',()=>{
  const frames=[{step:1,completedAtMs:15},{step:1,completedAtMs:20},{step:2,completedAtMs:30},{step:3,completedAtMs:116}];
  const stats=displayStats(frames,10,100);
  assert.equal(stats.fps,20);
  assert.equal(stats.p95,80);
  assert.equal(stats.basic,false);
  assert.equal(displayStats([],0).p95,6000);
});

const start={jobId:2,time:1,step:10,appliedAtMs:10};
function approved(us,ms,extra={}){
  const requestedMl=us/20000,n=Math.floor(us/1280);
  return {jobId:2,step:10+us,approvedAtMs:10+ms,time:1+us/1e6,n,created:n,initial:0,drained:0,requestedMl,
    remainder:requestedMl-n*.064,flags:0,compression:0,unsent:0,leaks:null,...extra};
}
const trace=(approvals,kind='real')=>({jobId:2,kind,start,approvals,frames:[],mode:'precision',mm:4,capacity:5000});
test('4 mm 경계와 늦게 승인된 묶음',()=>{
  const a=approved(5880000,5999),b=approved(5880320,6000);
  const early=validateSupply(trace([a,{...b,approvedAtMs:6010.01}]));
  assert.equal(early.pace,true);assert.equal(early.quantity,false);assert.equal(early.ml,293.952);
  const exact=validateSupply(trace([a,b]));
  assert.equal(exact.pace,true);assert.equal(exact.quantity,true);assert.equal(exact.safe,true);
  assert.equal(qualify({mode:'realtime',mm:5,capacity:3000,initial:0,n:2400,created:2400,drained:0,time:6}).room,375);
});
test('중간 오류, 막힘 종료, 잘못된 수지, 미측정 관통은 통과하지 않는다',()=>{
  const a=approved(5880000,5800),b=approved(6000000,6000);
  for(const change of [{flags:1},{remainder:1},{n:0},{unsent:.1},{unsent:NaN},{compression:NaN},{step:10},{epoch:1}]){
    assert.equal(validateSupply(trace([{...a,...change},b])).safe,false);
  }
  assert.equal(validateSupply(trace([a,{...b,block:'급수 중지',pour:false}])).safe,false);
  assert.equal(validateSupply(trace([approved(250000,200)],'audit')).pass,false);
  assert.equal(validateSupply(trace([approved(250000,200,{leaks:0})],'audit')).pass,true);
  assert.equal(validateSupply(trace([approved(6000000,120001)],'sim')).pass,false);
  assert.equal(validateSupply(trace([b],'sim')).pass,true);
  assert.equal(validateSupply({...trace([b],'sim'),invalid:'탭 숨김'}).pass,false);
  assert.equal(validateSupply({...trace([b],'sim'),capacity:2000}).pass,false);
  assert.equal(validateSupply({...trace([b],'sim'),approvals:[]}).ml,null);
});
test('실측 3회 이상과 모의 5회 및 독립 안전 검사가 모두 필요하다',()=>{
  const a={safe:true,pass:true},b={safe:true,pass:false},all=Array(5).fill(a);
  assert.equal(qualifySeries([a,a,b,b,b],all,a).pass,false);
  assert.equal(qualifySeries([a,a,a,b,b],all,a).pass,true);
  assert.equal(qualifySeries([a,a,a,b,b],all,b).pass,false);
  assert.equal(qualifySeries(all,all.slice(1),a).pass,false);
  assert.equal(qualifySeries([...all.slice(1),{...b,safe:false}],all,a).pass,false);
});

test('모의 6초 전수 관통 검사는 빠진 스텝 및 중간 누수를 거부한다',()=>{
  const a=approved(250000,100,{leaks:0,auditedSteps:250000});
  const b=approved(6000000,8000,{leaks:0,auditedSteps:6000000});
  const check=(x,y)=>validateSupply(trace([x,y],'audit6'));
  assert.ok(check(a,b).pass);
  assert.ok(!check({...a,leaks:1},b).pass);
  assert.ok(!check({...a,auditedSteps:249999},b).pass);
  assert.ok(!check(a,{...b,leaks:null}).pass);
});

import {seriesSummary} from '../scripts/liquid-browser-supply.mjs';
test('장치 전환이나 중단이 섞인 반복에서는 대표값을 공개하지 않는다',()=>{
  const ok={ml:300,safe:true};
  const metric=rows=>seriesSummary(rows,2,x=>x.ml);
  assert.equal(metric([ok]),null);
  assert.equal(metric([ok,{ml:20,safe:false}]),null);
  assert.equal(metric([ok,{ml:200,safe:true}]).median,250);
});
