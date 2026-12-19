// 액체 유동 34단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeProfile,profiler} from '../src/simulation/liquid/gpu/profile.js';
test('중첩 GPU 구간을 호스트 대기에 더하지 않고 예열을 제외한다',()=>{
  const data=Array.from({length:20},(_,i)=>({wait:i+1,density:1,missing:null}));
  const r=summarizeProfile([...data,{warmup:true,wait:500}]);
  assert.deepEqual(r.wait,{count:20,median:10.5,p95:19,worst:20});
  assert.equal(r.missing,null);
  const p=profiler(true);
  p.add({wait:4});p.add({wait:2});
  assert.equal(p.report().wait.median,3);
  assert.equal(profiler(false).report(),null);
});
test('새 모드의 빈 유리컵은 대표 급수 부하에서 비교하고 사용자 입력은 유지한다',async()=>{
  const {probeSeed}=await import('../src/simulation/liquid/gpu/probe.js');
  const seed={mode:'realtime',model:'pbf',cups:[{type:'glass'},{type:'beaker'}],fill:0};
  const load=probeSeed(seed);
  assert.equal(load.fill,100);assert.equal(seed.fill,0);
  assert.equal(probeSeed({...seed,mode:'legacy'}).fill,0);
  assert.equal(probeSeed({...seed,fill:125}).fill,125);
  assert.equal(probeSeed({...seed,cups:[{type:'boot'}]}).fill,0);
});
