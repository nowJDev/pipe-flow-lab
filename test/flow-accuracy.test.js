// flow-accuracy 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../src/simulation/flow/validation.js';
import {dfg} from '../src/simulation/flow/benchmarks.js';
const sample=(d,Cl)=>({d,loads:{coefficients:{Cd:dfg.Cd.reference,Cl}},converged:true,pressure:.118,fluxImbalance:.001,outletResidual:1e-8});
test('등급과 필수 행은 실행 전에 고정한다',()=>{
  for(const o of [{profile:'wrong'},{profile:'target',gridList:[20]},{gridList:[20,10]},{gridList:[40,40]},{gridList:[]},{solver:{uLat:Infinity}},{solver:{lattice:'d2q9',collision:'mrt'}},{solver:{storage:'f64'}}])
    assert.throws(()=>v.dfgRequest(o,'webgpu'));
  assert.deepEqual(v.dfgRequest({},'cpu').gridList,[10,20,40]);
});
test('최세밀 통과와 전체 실패 및 미실행을 분리한다',()=>{
  const rows=[sample(10,.014472),sample(20,.01162),sample(40,.01103)].map(s=>v.gradeDfg(s,dfg,'legacy'));
  assert.deepEqual(rows.map(s=>s.status),['fail','pass','pass']);
  const r=v.aggregate(rows,[10,20,40]);
  assert.equal(r.suiteStatus,'fail');assert.equal(r.finestStatus,'pass');
  assert.equal(v.aggregate(rows.slice(1),[10,20,40]).suiteStatus,'incomparable');
  assert.equal(v.aggregate(rows.slice(0,2),[10,20,40]).finestStatus,'incomparable');
  assert.equal(v.aggregate(rows,[10,20,40],true).suiteStatus,'cancelled');
});
test('정밀 허용폭, 누락과 유량 단위',()=>{
  const row=sample(40,.01103);row.fluxImbalance=.001;
  const strict=v.gradeDfg(row,dfg,'target');
  assert.equal(strict.status,'fail');assert.equal(strict.legacyStatus,'pass');
  assert.equal(strict.metrics[3].value,.1);assert.equal(strict.metrics[3].unit,'%p');
  assert.equal(v.gradeDfg({...row,pressure:NaN},dfg,'legacy').status,'fail');
  assert.equal(v.gradeDfg({...row,converged:false},dfg,'legacy').status,'fail');
});
test('지원하지 않는 검증 버전과 적용할 수 없는 옵션을 조용히 무시하지 않는다',()=>{
  for(const input of [{schemaVersion:'9'},{caseVersion:'9'},{solver:{collision:'mrt',rates:{bulk:2}}},
    {solver:{outletRule:'unknown'}},{solver:{rates:{third:.9}}}])
    assert.throws(()=>v.dfgRequest(input,'webgpu'));
  assert.equal(v.dfgRequest({},'cpu').schemaVersion,'2.0');
});
test('강화된 안정성에 미달해도 마지막 세 구간의 기존 판정을 분리한다',()=>{
  const legacy=sample(40,.01103);
  const row=v.gradeDfg({...legacy,legacy,converged:false},dfg,'target');
  assert.equal(row.status,'fail');
  assert.equal(row.legacyStatus,'pass');
});
