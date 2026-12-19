// 압축·보정 정지 조건, 오류 시 정수 시간 및 급수 상태의 복귀를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {add} from '../src/simulation/liquid/particles.js';
import {correctionDecision} from '../src/simulation/liquid/pbf.js';
const empty=()=>experiment({d:.005,mode:'realtime',model:'pbf',cups:[],capacity:32,height:.17,nozzle:0,rate:50});

test('최대 압축과 위치 보정을 둘 다 보고 급수 시 최소 두 번 보정한다',()=>{
  assert.equal(correctionDecision(1,.00049,.01,false),'accept');
  assert.equal(correctionDecision(1,.00049,.01,true),'continue');
  assert.equal(correctionDecision(2,.0005,.01,true),'continue');
  assert.equal(correctionDecision(2,.00049,.0101,true),'continue');
  assert.equal(correctionDecision(4,.02,.05,true),'accept');
  assert.equal(correctionDecision(4,.02001,.05,true),'continue');
  assert.equal(correctionDecision(6,.02,.05001,true),'retry');
  const s=empty();
  cpuAdvance(s,.001);assert.equal(s.correction.iterations,0);
  s.pour=true;
  assert.equal(cpuAdvance(s,.0025),.0025);
  assert.equal(s.correction.iterations,2);
  s.pour=false;cpuAdvance(s,.001);
  assert.equal(s.correction.iterations,1);
});
test('미수렴 또는 비유한 입력은 마지막 승인 상태를 보존한다',()=>{
  const s=empty();s.pour=true;
  for(let i=0;i<24;i++)add(s,0,.05,0);
  const y=s.y.slice();
  assert.throws(()=>cpuAdvance(s,.004),/미수렴/);
  assert.equal(s.time,0);assert.equal(s.step,0);
  assert.equal(s.serial,24);assert.equal(s.n,24);
  assert.equal(s.created,0);assert.equal(s.remainder,0);assert.equal(s.cursor,undefined);
  assert.deepEqual(s.y,y);
  s.u[0]=NaN;
  assert.throws(()=>cpuAdvance(s,.004),/속도/);assert.equal(s.time,0);
});
