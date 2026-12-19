// 연구 형식의 격자 속도와 실제 시각, 과거 원통 측정 재판정을 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {dfgRequest,regradeDfg} from '../src/simulation/flow/validation.js';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {schedule} from '../src/simulation/flow/observation.js';
import {buildD2Case} from '../src/simulation/flow/d2q9.js';

test('연구 전용 0.01 격자 속도와 D2Q9 40셀 고정 시각을 일치시킨다',()=>{
  const req={gridList:[40],profile:'target',schemaVersion:'4.0',solver:{lattice:'d2q9',uLat:.01,population:'shifted'}};
  const {solver,stopT}=dfgRequest(req,'cpu');
  const {config}=buildD2Case(40,solver);
  assert.equal(config.conditions.levels[0].tau,.56);
  const {period,maxSteps}=schedule(40,.01,stopT);
  assert.equal(period,640);
  assert.equal(maxSteps,640000);
  for(const schemaVersion of ['2.0','3.0'])assert.throws(()=>dfgRequest({...req,schemaVersion},'cpu'));
  assert.throws(()=>dfgRequest({...req,profile:'legacy'},'cpu'));
  assert.throws(()=>schedule(40,.015,160));
  const samples=Array.from({length:10},(_,i)=>({end:maxSteps-(9-i)*period,Cd:dfg.Cd.reference,Cl:dfg.Cl.reference,
    Cs:0,Cm:0,pressure:dfg.pressure.reference,residual:1e-6,fluxImbalance:.0001}));
  const row={d:40,steps:maxSteps,timeD:160,applied:{schemaVersion:'4.0',uLat:.01,stopT},sampling:{period},window:{samples},outletResidual:1e-8};
  const grade=()=>regradeDfg(row,dfg,'target').status;
  assert.equal(grade(),'pass');
  row.applied.schemaVersion='3.0';
  assert.equal(grade(),'incomparable');
  row.applied.schemaVersion='4.0';
  row.applied.stopT=row.timeD=160.001;
  row.steps+=4;
  for(const p of samples)p.end+=4;
  assert.equal(grade(),'incomparable');
});
