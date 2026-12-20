// 세 레벨의 공통 면적과 세 반복의 겹침을 구분한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {wallSeries} from '../src/simulation/flow/wall-series.js';
const create=()=>Array.from({length:3},()=>[64,128,256].map((d,i)=>({
  d,stable:true,conditionKey:'car45-v1',timeD:8.645,Cd:1,Cl:0,
  samples:[{id:1,side:1,areaD2:1,partId:'car0',valid:true,d,cp:[0,.02,.025][i]},
    {id:2,side:1,areaD2:.01,partId:'car0',valid:true,d:64,cp:0}]
})));
test('세 반복의 추세와 시각, 하중, 실제 소유 해상도, 첫 실패를 보존한다',()=>{
  const trials=create();
  trials[1][1].samples.reverse();
  const r=wallSeries(trials);
  assert.equal(r.trend,'decreasing');
  assert.equal(r.status,'pass');
  assert.equal(r.comparisons[0][0].status,'fail');
  assert.equal(r.comparisons[0][1].status,'pass');
  assert.equal(r.comparisons[0][1].loadStatus,'pass');
  assert.equal(r.comparisons[0][0].unchanged.mae,0);
  assert.equal(r.comparisons[0][0].refined.mae,.02);
  trials[0][2].samples[0].cp=.04;
  assert.equal(wallSeries(trials).trend,'overlap');
  trials[0][1].stable=false;
  assert.equal(wallSeries(trials).status,'incomparable');
});
test('한 레벨 누락과 계획·시각·조건 차이를 통과시키지 않는다',()=>{
  const trials=create();
  trials[0].pop();
  const r=wallSeries(trials);
  assert.equal(r.status,'incomparable');
  assert.equal(r.comparisons[0][0].status,'fail');
  for(const change of [{timeD:9},{conditionKey:'car270'},{samples:[]},{samples:null}]) {
    const t=create();
    Object.assign(t[2][2],change);
    assert.equal(wallSeries(t).status,'incomparable');
  }
});
test('세 레벨 공통 마스크가 부족하면 쌍별 판정만 허용한다',()=>{
  const t=create();
  for(const run of t)for(const row of run){
    row.samples=Array.from({length:100},(_,i)=>({...row.samples[0],id:i,valid:true,areaD2:1}));
  }
  for(let i=0;i<4;i++){
    t[0][0].samples[i].valid=false;
    t[0][2].samples[4+i].valid=false;
  }
  const result=wallSeries(t);
  assert.equal(result.status,'incomparable');
  assert.equal(result.comparisons[0][0].status,'fail');
  assert.equal(result.comparisons[0][1].status,'pass');
  assert.equal(result.common.coverage,.92);
});

import * as series from '../src/simulation/flow/wall-series.js';
import { wallPair } from '../src/simulation/flow/wall-series.js';

test('부품 공통 면적 90% 경계와 역행하는 격자 세대를 구분한다',()=>{
 const [a,b]=create()[0];
 for (const [i,r] of [a,b].entries()) {
   r.planEpoch=i+1;
   r.samples=Array.from({length:30},(_,k)=>({...r.samples[0],partId:k<10?'mirror':'body',id:k,valid:i===0||k!==0}));
 }
 assert.equal(wallPair(a,b).status,'fail');
 b.samples[1].valid=false;
 assert.match(wallPair(a,b).reason,/부품/);
 b.samples[1].valid=true;
 b.planEpoch=1;
 assert.equal(wallPair(a,b).status,'incomparable');
});

test('정책 간 비교는 양쪽 쌍의 유효 표본 교집합에 같은 면적을 적용한다',()=>{
 const row=(id,deltaCp)=>({id,areaD2:1,partId:'fin',side:1,deltaCp});
 const a=Array.from({length:100},(_,id)=>row(id,id===1?null:.02));
 const b=Array.from({length:100},(_,id)=>row(id,id===2?null:.01)).reverse();
 const r=series.policyIntersection(a,b);
 assert.equal(r.coverage,.98);
 assert.ok(Math.abs(r.baseline-.02)<1e-10);
 assert.ok(Math.abs(r.candidate-.01)<1e-10);
 b[0].partId='body';
 assert.equal(series.policyIntersection(a,b).status,'incomparable');
});

test('네 정책은 지정한 배치, 시각과 공통 유효 면적을 고정해 압력과 하중을 각각 검사한다',()=>{
  const set=Object.fromEntries(['A','B','C','D'].map(id=>[id,create().map(rows=>rows.map((r,i)=>({
    ...r,planEpoch:i,planId:'AC'.includes(id)?'original'+i:'protected'+i,
    samples:r.samples.map(p=>({...p,valid:!(id==='D'&&p.id===2)}))
  })))]));
  set.B[0][2].samples.reverse();
  const r=series.policyMatrix(set);
  assert.equal(r.status,'diagnostic');
  assert.equal(r.coverage,1/1.01);
  assert.equal(r.policies.A.trend,'decreasing');
  assert.equal(r.policies.A.common.strict[0][0].status,'fail');
  assert.equal(r.policies.C.qualified,true);
  set.C[2][2].Cd=1.1;
  assert.equal(series.policyMatrix(set).policies.C.qualified,false);
  set.D[2][2].planId='changed';
  assert.match(series.policyMatrix(set).reason,/배치/);
  set.D[2][2].planId='protected2';
  set.A[2][2].samples[1].partId='fin';
  assert.equal(series.policyMatrix(set).status,'incomparable');
});
test('결측이 한 부품에 집중되면 전체 면적이 충분해도 네 정책을 비교할 수 없다',()=>{
  const p=Array.from({length:100},(_,id)=>({partId:id<5?'fin':'main',areaD2:1,side:1,id,deltaCp:0}));
  const q=structuredClone(p);
  q[1].deltaCp=null;
  assert.equal(series.policyMask({A:p,B:p,C:p,D:q}).status,'incomparable');
  q[1].deltaCp=.012;
  const r=series.policyMask({A:p,B:p,C:p,D:q});
  assert.equal(r.mae.A,0);
  assert.equal(r.mae.D,.012/100);
  assert.equal(r.count,100);
  assert.equal(r.byPart.fin.coverage,1);
  assert.equal(series.policyMask({A:p,B:p,C:p,D:q.slice(1)}).status,'incomparable');
});

test('본시험 36행에서 실제 변경과 격자별 차이를 분리하고 예비 해 혼용을 거절한다',()=>{
  const sets=Object.fromEntries([...'ABCD'].map(id=>[id,create().map(rows=>rows.map((r,i)=>({
    ...r,planEpoch:i+3,planId:'AC'.includes(id)?'original'+i:'protected'+i,
    requestedPolicy:id,pilotId:'BD'.includes(id)?'pilot':null,pilotEpoch:1,
    movedTiles:0,extendedRows:0,samples:r.samples.map(p=>({...p,pointD:[0,0,p.id]}))
  })))]));
  const check=()=>series.policyMatrix(sets);
  assert.equal(check().effects?.['B-A']?.status,'unconfirmed');
  for(const id of 'BD')for(const rows of sets[id])rows[2].movedTiles=1;
  assert.equal(check().effects['B-A'].status,'measured');
  assert.deepEqual(check().effects['D-C'].mae,[[0,0],[0,0],[0,0]]);
  assert.equal(check().effects['C-A'].status,'unconfirmed');
  for(const modify of [
    r=>r.pilotId='different',r=>r.pilotEpoch=r.planEpoch,
    r=>r.samples[1].id=1,r=>r.samples[1].pointD[0]=.1,r=>r.stable=false]){
    const bad=structuredClone(sets);
    modify(bad.D[2][2]);
    assert.equal(series.policyMatrix(bad).status,'incomparable');
  }
  sets.A.pop();
  assert.equal(check().status,'incomparable');
});

test('부품 지도와 편향, 가중 백분위, 극값 위치는 저장한 정책 교집합을 사용한다',async()=>{
  const samples=Array.from({length:20},(_,i)=>({id:i,side:1,partId:'wing',areaD2:1,
    pointD:[i,0,0],indices:[i,i,i],barycentric:[1,0,0],deltaCp:i===0?100:i===1?-2:1}));
  const a=structuredClone(samples);
  a[0].deltaCp=null;
  const report=series.policyMask({A:a,B:samples});
  assert.equal(report.coverage,.95);
  const stats=report.metrics?.B;
  assert.equal(stats?.byPart.wing.mae,20/19);
  assert.equal(stats.bias,16/19);
  assert.equal(stats.p95,2);
  assert.deepEqual(stats.peak.pointD,[1,0,0]);
  const {projectPolicy}=await import('../src/simulation/flow/surface-samples.js');
  const delta=projectPolicy(20,samples,report.commonIds);
  assert.equal(delta.surfaceValid[0],0);
  assert.equal(delta.Cp[1],-2);
  assert.equal(delta.absolute[1],2);
});

test('원자료 재판정은 36개 행의 실제 증거, 반복 번호와 단계, 등급을 검사한다',async()=>{
  const {policyRows,policyPassed}=await import('../scripts/flow-policy-record.js');
  const rows=[];
  for(const requestedPolicy of 'ABCD')for(const [i,trial] of create().entries())for(const [j,row] of trial.entries()){
    const planId=('BD'.includes(requestedPolicy)?'protected':'base')+j;
    const extendedRows=Number('CD'.includes(requestedPolicy)),movedTiles=Number('BD'.includes(requestedPolicy));
    rows.push({...row,run:i+1,steps:2128,audited:true,planId,wallPlanId:planId,planEpoch:3+j,
      timeD:8.645,deviceId:'GPU1',worker:'worker.js',appliedPolicy:requestedPolicy,requestedPolicy,
      pilotId:'same',pilotEpoch:1,movedTiles,extendedRows,eligibleTiles:2,
      samples:row.samples.map(p=>({...p,pointD:[p.id,0,0],cp:[0,.005,.006][j]}))});
  }
  assert.equal(policyPassed(policyRows(rows)),true);
  for(const change of [{run:1},{steps:32},{audited:false},{worker:'other.js'},{deviceId:'other'},
    {appliedPolicy:'A'},{Cl:.1},{wallPlanId:'different'}]){
    const changed=rows.with(-1,{...rows.at(-1),...change});
    assert.equal(policyPassed(policyRows(changed)),false);
  }
  assert.equal(policyPassed(policyRows(rows.slice(1))),false);
});

test('조건 불충족과 수렴 후 타일 후보가 없는 경우를 구분한다',()=>{
  const record=(stable,pilot)=>series.wallApplication({refinement:'protected'},'plan',null,pilot,{byPart:{}},stable);
  assert.equal(record(false).skipReason,'unconverged');
  assert.equal(record(true,{noCandidates:true}).skipReason,'no-candidates');
  assert.equal(record(true,{pilotId:'p'}).skipReason,'no-tile-change');
});

test('예산 재계획으로 B와 D 배치가 달라지면 대조군까지 재측정한다',async()=>{
  const {budgetRetry}=await import('../scripts/flow-policy-record.js');
  const a={requestedPolicy:'B',d:128,planId:'first'};
  const b={...a,requestedPolicy:'D',planId:'reduced',pressure:{budgetAttempts:[{selected:32}]}};
  assert.equal(budgetRetry([a,b]),true);
  assert.equal(budgetRetry([{...a,planId:'reduced'},b]),false);
  assert.equal(budgetRetry([a,{...b,pressure:null}]),false);
  assert.equal(budgetRetry([a,{...b,d:256}]),false);
});
