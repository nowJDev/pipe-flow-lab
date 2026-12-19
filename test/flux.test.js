// 여섯 격자면의 유량 방향과 셰이더 준비 실패 시 장치별 복구를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { faceDirections, selectExchange } from '../src/simulation/flow/coupling.js';
import { directions, opposite } from '../src/simulation/flow/lbm.js';

test('여섯 면은 대각선 네 개와 축 하나를 순서대로 보존한다',()=>{
  const expected=[[1,7,9,11,13],[3,7,10,15,17],[5,11,14,15,18]];
  for(const axis of [0,1,2]) for(const sign of [-1,1]) {
    const ids=faceDirections(axis,sign);
    assert.deepEqual(ids,expected[axis].map(i=>sign>0?i:opposite[i]).sort((a,b)=>a-b));
    for(const f of [()=>1,i=>Math.sin(i),i=>Number(i===7)]) {
      const sum=set=>set.reduce((a,j)=>a+f(j)-f(opposite[j]),0);
      assert.equal(sum(ids),sum(directions.flatMap((v,i)=>v[axis]===sign?[i]:[])));
    }
  }
  assert.throws(()=>faceDirections(3,1));
  assert.throws(()=>faceDirections(2,0));
});
test('특화 셰이더 실패는 해당 장치의 기준 경로로 한 번만 복구한다',async()=>{
  const calls=[],ctx={device:{}};
  const build=async(d,v)=>{
    calls.push(v);
    if(d===ctx.device&&v==='specialized')throw Error('compile');
    return {variant:v};
  };
  for(let i=0;i<2;i++) assert.equal((await selectExchange(ctx,'specialized',build)).variant,'reference');
  assert.deepEqual(calls,['specialized','reference']);
  assert.equal((await selectExchange({device:{}},'specialized',build)).variant,'specialized');
  await assert.rejects(selectExchange({device:{}},'reference',async()=>{throw Error('both')}),/both/);
});
test('실행 시간 중앙값과 범위는 예열을 제외하고 각 구간별로 계산한다',async()=>{
  const {timingStats}=await import('../scripts/compare-flux.js');
  const rows=[100,8,4,6].map((total,i)=>({fixed:!i,reference:{total,solve:total/2}}));
  const stats=timingStats(rows,'reference');
  assert.deepEqual(stats.total,{min:4,median:6,max:8});
  assert.deepEqual(stats.solve,{min:2,median:3,max:4});
});
