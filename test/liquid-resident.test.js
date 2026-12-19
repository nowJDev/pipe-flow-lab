// GPU 상주 모드의 메모리 검사와 장치 복구·재선택 경계를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkBudget, journal, restore, pointBytes, retain} from '../src/simulation/liquid/gpu/resume.js';

test('입자 한도와 장치 한도를 모두 검사한다',()=>{
  const cap=2000,lim={maxBufferSize:1e6,maxStorageBufferBindingSize:cap*pointBytes,maxStorageBuffersPerShaderStage:8};
  assert.doesNotThrow(()=>checkBudget(cap,lim));
  assert.throws(()=>checkBudget(cap+1,lim));
  assert.throws(()=>checkBudget(NaN,lim));
});

test('두 복구점과 명령 번호를 사용해 승인 경계까지만 한 번씩 재생한다',()=>{
  const log=journal(7),s={step:0,time:0,lastSeq:0,n:0,id:new Uint32Array(3)};
  retain(log,s);
  s.id[0]=8;s.n=1;s.step=1;s.lastSeq=1;s.time=.4;
  retain(log,s);
  s.id[0]=42;
  log.entries.push({seq:1},{seq:2},{seq:2},{dt:.05});
  const out=restore(log,7,(state,m)=>{state.lastSeq=m.seq;state.n++;},(state,dt)=>{state.step++;state.time+=dt;});
  assert.equal(out.step,2);
  assert.equal(out.time,.45);
  assert.equal(out.n,2);
  assert.equal(out.id[0],8);
  assert.equal(restore(log,8),null);
  assert.equal(restore(log,7).n,1);
});

test('미완성 복구점은 무시하고 이전 상태와 기록을 재생한다',()=>{
  const log=journal(1);
  retain(log,{step:1,lastSeq:1});
  log.entries.push({dt:1});
  log.slots.push({complete:false});
  assert.equal(restore(log,1,null,s=>s.step++).step,2);
});

test('GPU가 보낸 통과 후보를 유한 단면과 재통과 띠에서 다시 검증한다',async()=>{
  const {observeCandidate}=await import('../src/simulation/liquid/gpu/resume.js');
  const s={d:.005,time:1,unit:.125,inv:{tracks:[new Map()],flux:{}},cups:[{type:'boot'}],id:[2]};
  observeCandidate(s,0,0,[0,98,0],[0,101,0],.01);
  assert.deepEqual(s.inv.flux,{});
  observeCandidate(s,0,0,[0,101,0],[0,102,0],.01);
  assert.equal(s.inv.flux['A.rim'].positive,.125);
  observeCandidate(s,0,0,[45,102,0],[45,98,0],.01);
  assert.equal(s.inv.flux['A.rim'].negative,0);
});

test('자동 장치 선택은 재고와 시간 조건을 만족하는 실측값만 채택한다',async()=>{
  const {eligible}=await import('../src/simulation/liquid/gpu/probe.js');
  const record={cpu:10,cost:1,p95:2,ratio:1,delta:0};
  assert.ok(eligible(record));
  for(const change of [{cost:20},{ratio:.8},{p95:40},{delta:2},{cost:NaN}])assert.ok(!eligible({...record,...change}));
});
