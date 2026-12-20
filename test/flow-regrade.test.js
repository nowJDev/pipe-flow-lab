// flow-regrade 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../src/simulation/flow/validation.js';
import {dfg} from '../src/simulation/flow/benchmarks.js';
const row={d:40,steps:320000,timeD:160,applied:{uLat:.02,stopT:160},sampling:{period:320},outletResidual:1e-8,
  window:{samples:Array.from({length:10},(_,i)=>({end:320000-(9-i)*320,Cd:dfg.Cd.reference,Cl:dfg.Cl.reference,
    Cs:0,Cm:0,pressure:dfg.pressure.reference,residual:1e-6,fluxImbalance:.0008}))}};
test('마지막 열 구간을 다시 판정하고 결측, 시간 불안정과 기준 오차를 분리한다',()=>{
  const copy=JSON.parse(JSON.stringify(row));
  assert.equal(v.regradeDfg(copy,dfg,'precision').status,'pass');
  const t=v.regradeDfg(copy,dfg,'target');
  assert.equal(t.status,'fail');
  assert.ok(t.reasons.length>=2&&t.metrics[3].margin<0);
  assert.deepEqual(row,copy);
  copy.window.samples[1].end=copy.window.samples[0].end;
  for(const r of [copy,{...row,d:20},{...row,window:null},{...row,timeD:159}])
    assert.equal(v.regradeDfg(r,dfg,'target').status,'incomparable');
});
test('2.0 호환과 3.0 명시적 이동 분포',()=>{
  const solver={population:'shifted',forceMode:'centered',wallRule:'conservative'};
  assert.throws(()=>v.dfgRequest({solver},'webgpu'));
  assert.equal(v.dfgRequest({schemaVersion:'3.0',solver},'webgpu').solver.population,'shifted');
  for(const key of ['forceMode','population','wallRule','unknown'])
    assert.throws(()=>v.dfgRequest({schemaVersion:'3.0',solver:{...solver,[key]:'x'}},'cpu'));
});
test('세 반복 평균과 실제 완화 시간, 키 순서, 단일 추정과 연속 검증',()=>{
  const rows=[20,40,80,160].map((d,i)=>{
    const applied=i%2?{uLat:.02,stopT:160}:{stopT:160,uLat:.02};
    const x={converged:true,d,applied,timeD:160,steps:8000*d,conditions:{reD:20,levels:[{d,tau:.5+.003*d}]}};
    return {...x,trials:[1,-1,0].map(y=>({...x,metrics:[{id:'Cd',value:2+3/d**2+y*1e-7}]}))};
  });
  const g=v.series(rows).Cd;
  assert.equal(g[1].consistency,'pass');
  assert.ok(Math.abs(g[1].extrapolated-2)<1e-10);
  rows[3].conditions.levels[0].tau+=.1;
  assert.equal(v.series(rows).Cd[1].fine,null);
});

import {readFileSync} from 'node:fs';
test('원통의 두 격자 계열과 저속 대조를 기록에서 독립 재판정한다',()=>{
  const raw=JSON.parse(readFileSync(new URL('../docs/flow-detail/windows-36-55.json',import.meta.url)));
  for(const r of raw) r.status='pass';
  const replay=v.replayDfg(raw,dfg);
  assert.deepEqual(replay.precision.rows.map(r=>r.status),['fail','pass','pass','pass']);
  assert.deepEqual(replay.target.rows.map(r=>r.status),['fail','pass','pass']);
  assert.equal(replay.target.finestStatus,'pass');
  assert.equal(replay.target.suiteStatus,'fail');
  assert.equal(replay.precision.gridSeries.Cd.length,2);
  assert.equal(replay.slow.rows[0].d,40);
  assert.equal(replay.slow.rows[0].applied.uLat,.01);
  const dup=[...raw,raw[0]];
  assert.equal(v.replayDfg(dup,dfg).slow.suiteStatus,'incomparable');
  raw[0].applied.probeRule='both';
  assert.equal(v.replayDfg(raw,dfg).slow.suiteStatus,'incomparable');
});
test('원통 실험은 조건 하나씩만 변경하고 같은 10개 관측창에서 비교한다',()=>{
  const plan=v.dfgExperiments();
  assert.equal(plan.length,6);
  for(const {axis,solver} of plan.slice(1)){
    assert.deepEqual(Object.keys(solver).filter(k=>solver[k]!==plan[0].solver[k]),[axis]);
    assert.equal(v.dfgRequest({schemaVersion:'4.0',profile:'precision',stopT:160,solver},'webgpu').stopT,160);
  }
});
