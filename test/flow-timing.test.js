// flow-timing 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedTiming} from '../scripts/flow-timing.js';
test('예열 제외와 시간·동등성·메모리 채택 조건을 동시에 적용한다',()=>{
 const sample=Array.from({length:6},(_,i)=>({index:i,equal:true,
   base:{ms:i?100:1,bytes:150,steps:2128},candidate:{ms:i?90:500,bytes:100,steps:2128}}));
 const ok=pairedTiming(sample);
 assert.equal(ok.eligible,true);assert.equal(ok.faster,true);assert.equal(ok.base.median,100);
 for(const change of [{interrupted:true},{steps:32},{failed:true},{ms:0}]){
   const altered=structuredClone(sample);Object.assign(altered[3].candidate,change);
   assert.equal(pairedTiming(altered).eligible,false);
 }
 sample[2].equal=false;
 assert.equal(pairedTiming(sample).eligible,false);
});

import {wallPolicy} from '../scripts/flow-timing.js';
test('메모리 절감과 별개로 시간 범위가 겹치거나 장치가 바뀌면 자동 채택하지 않는다',()=>{
  const sample=Array.from({length:6},(_,index)=>({index,equal:true,wallEqual:true,first:index%2?'candidate':'base',
    base:{key:'grid',deviceId:'A',status:'converged',surfaceMode:'wall',ms:100,bytes:150,steps:2128},
    candidate:{key:'grid',deviceId:'A',status:'converged',surfaceMode:'wall',ms:index===1?100:90,bytes:100,steps:2128}}));
  const decide=()=>wallPolicy(pairedTiming(sample,{wall:true}),{key:'grid',wallStatus:'pass',loadStatus:'pass'});
  assert.equal(decide().qualified,false);
  sample[1].candidate.ms=99;
  assert.equal(decide().qualified,true);
  sample[1].candidate.deviceId='B';
  assert.equal(decide().qualified,false);
  sample.pop();
  assert.equal(decide().qualified,false);
});
test('활성 셀 제출은 고체와 고스트를 생략하고 벽 주소를 그대로 유지한다',async()=>{
  const {activeLinks}=await import('../src/simulation/flow/webgpu.js');
  const links=Uint32Array.of(0xffffffff,0,5,0xffffffff,0,123,124);
  const result=activeLinks(links,5);
  assert.deepEqual([...result.links],[...links,1,2,4,3]);
  assert.equal(result.count,3);
  assert.throws(()=>activeLinks(Uint32Array.of(0xffffffff),1));
});

test('자동 채택 전 같은 Worker, 장치와 조건의 전체 정책 판정을 요구한다',async()=>{
  const {authorizeWallTiming}=await import('../scripts/flow-policy-record.js');
  const summary={qualified:true};
  const run={worker:'a',conditionKey:'car45',deviceId:'gpu'};
  const proof={...run,passed:true};
  assert.equal(authorizeWallTiming(summary,run,proof).qualified,true);
  for(const change of [{worker:'b'},{conditionKey:'plane45'},{deviceId:'other'},{passed:false}])
    assert.equal(authorizeWallTiming(summary,run,{...proof,...change}).qualified,false);
  assert.equal(authorizeWallTiming(summary,run).qualified,false);
});
