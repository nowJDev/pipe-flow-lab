// 장치 노출과 실제 계산, 자동 표시 품질, 실행 보고서의 필수 증거를 구별한다.
import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as runtime from '../src/runtime-support.js';
import {nextLevel} from '../src/display-quality.js';
import {evidenceRecord} from '../src/guide/record.js';
import * as report from '../scripts/check-roadmap.mjs';
import {checkSST,purposeReport} from '../scripts/roadmap-audit.js';

test('P79 숨긴 API, 할당 실패, 장치 손실은 WebGPU 수치 검사를 통과하지 않는다',async()=>{
  const probe=async gpu=>runtime.probeDevice({navigator:{gpu},isSecureContext:true,performance});
  assert.equal((await probe()).status,'unavailable');
  assert.equal((await probe({requestAdapter:async()=>null})).status,'unavailable');
  const broken={requestAdapter:async()=>({requestDevice:async()=>{throw Error('allocation');}})};
  assert.equal((await probe(broken)).status,'failed');
  const lost={requestAdapter:async()=>({requestDevice:async()=>({lost:Promise.resolve({message:'loss'}),
    limits:{},createBuffer(){throw Error('lost');},destroy(){}})})};
  assert.notEqual((await probe(lost)).status,'pass');
});
test('P79 비활성·복구·고정·수동 구간의 지연으로 품질을 변경하지 않는다',()=>{
  for(const edit of [{interrupted:true},{recovering:true},{locked:true},{manual:true}]){
    assert.equal(nextLevel([{p95:40},{p95:40,...edit}],2).level,2);
    assert.equal(nextLevel(Array(5).fill({p95:16,...edit}),1).level,1);
  }
});
test('P80 장치 대체, 빈 측정값 및 과거 기록은 현재 실행의 통과로 처리하지 않는다',()=>{
  const state={channel:'liquid',requested:{device:'resident'},backend:'CPU',jobId:2,step:12};
  const r=evidenceRecord(state,[{id:'balance',value:0,unit:'mL',status:'pass'}]);
  assert.equal(r.fallback,true);
  assert.equal(r.axes[0].value,0);
  assert.equal(r.values.balance,0);
  assert.equal(r.status,'incomparable');
  const prior=evidenceRecord({...state,origin:'archive'},[]);
  assert.equal(prior.status,'incomparable');
  assert.equal(prior.codeVersion,null);
});
test('P80 필수 항목은 버전 혼합, 예열, 중복과 구간 미검사 시 채택하지 않는다',()=>{
  const run={runId:'test',caseId:'P54',schemaVersion:4,codeVersion:'a',warmup:false,
    data:{target:45,checked:45,penetrations:0,unresolved:0}};
  const check=(...runs)=>report.auditRoadmap({codeVersion:'a',runs}).results.P54.status;
  assert.equal(check(run),'pass');
  for(const edit of [{warmup:true},{schemaVersion:3},{codeVersion:'b'},{data:{}}])
    assert.equal(check({...run,...edit}),'incomparable');
  assert.equal(check(run,run),'incomparable');
  assert.equal(check({...run,data:{...run.data,penetrations:1}}),'fail');
  assert.equal(report.auditRoadmap({codeVersion:'a',runs:[run]}).status,'incomparable');
});

test('P48 실제 급수 4계열에서 혼합 장치 대체와 시각 불일치를 검출한다',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../docs/roadmap/supply-48.json',import.meta.url),'utf8'));
  const check=()=>report.auditRoadmap(manifest).results.P48;
  const data=manifest.runs[0].data;
  assert.equal(data.length,4);
  for(const g of data){
    const r=check().results[g.mm+'/'+g.device];
    assert.equal(r.simulated,5);assert.equal(r.auditOK,true);
    assert.equal(r.passed,g.rows.filter(x=>x.kind==='real'&&x.index&&x.pass).length);
  }
  const row=data[0].rows[1];
  row.backend='WebGPU 혼합';
  assert.equal(check().status,'incomparable');
  row.backend='WebGPU 상주';row.elapsedMs++;
  assert.equal(check().status,'incomparable');
});
test('P48 마지막 기본 급수의 5회 통과와 4 mm 단건 미달을 섞지 않는다',()=>{
  const {first,precision,data}=JSON.parse(readFileSync(new URL('../docs/roadmap/supply-48-recheck.json',import.meta.url),'utf8'));
  const grade=report.supplyReport(data);
  assert.equal(grade.status,'pass');
  assert.equal(grade.passed,5);assert.equal(grade.simulated,5);assert.equal(grade.auditOK,true);
  assert.equal(grade.medianMl,298.625);
  assert.equal(first.click.ml,298.125);
  assert.equal(precision.pass,false);
  assert.equal(precision.request.worker,data.worker);
  assert.equal(precision.mm,4);assert.equal(precision.ml,238.784);
});
test('P76 비직교각과 치우침 상한을 넘은 격자는 수지가 맞아도 거부한다',()=>{
  const data=[1,2,3].map(i=>({meshId:String(i),wallDistance:.1,nonOrthogonality:40,skewness:.4,
    invalidIds:[],fluxError:.01/i,massError:.0001,yPlus:[.9]}));
  const run={caseId:'P76',codeVersion:'a',runId:'mesh',warmup:false,schemaVersion:4,data};
  const check=()=>report.auditRoadmap({codeVersion:'a',runs:[run]}).results.P76.status;
  assert.equal(check(),'pass');
  data[1].nonOrthogonality=61;
  assert.equal(check(),'fail');
  data[1].nonOrthogonality=60;data[1].skewness=.51;
  assert.equal(check(),'fail');
});
test('P80 이송 복귀 실패와 누락 구간은 목적과 기존 성공률을 분리한다',()=>{
  const row={status:'passed',initialMl:1,receivedMl:1,remainingMl:0,trayMl:0,airMl:0,time:1,steps:10,
    purpose:{status:'pass',usefulMl:1,efficiency:1},returned:true,residual:0,leaks:0,
    continuous:{target:10,checked:10,penetrations:0,unresolved:0}};
  const check=r=>purposeReport({rows:[r]},()=>({n:1,status:'pass',counts:{untested:0}}));
  assert.equal(check(row).status,'pass');
  assert.equal(check({...row,returned:false}).status,'fail');
  assert.equal(check({...row,continuous:null}).status,'incomparable');
  assert.equal(check({...row,continuous:{...row.continuous,unresolved:1}}).status,'fail');
  assert.equal(check({...row,purpose:{...row.purpose,usefulMl:.5}}).status,'incomparable');
});

test('P80 난류 10회 수렴에 안정 플래그만 믿지 않고 모든 잔차와 하중 변동을 확인한다',()=>{
  const history=Array.from({length:10},(_,i)=>({step:i+1,Cd:1,Cl:.01,stable:true,imbalance:.0001,
    relative:{momentum:1e-7,continuity:1e-6,k:1e-5,omega:1e-9}}));
  const check=()=>checkSST({history,yPlus:[.5,1]});
  assert.equal(check().status,'pass');
  history[0].relative.k=.0001;
  assert.equal(check().status,'fail');
  history[0].relative.k=.00001;
  history[9].Cl=.011;
  assert.equal(check().status,'fail');
  history.shift();
  assert.equal(check().status,'incomparable');
});
