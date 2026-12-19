// D3Q19 검증 경로의 trt 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCase} from '../src/simulation/flow/benchmarks.js';
import {lattice} from '../src/simulation/flow/lbm.js';
import {channel} from '../src/simulation/flow/plates.js';
import {collisionRates} from '../src/simulation/flow/conditions.js';

test('TRT의 완화율이 같으면 BGK로 환원하고 Λ를 바꾸면 경계 해도 바뀐다',()=>{
  const plus=.56;
  const equal={collision:'trt',lambda:(plus-.5)**2};
  const rates=collisionRates(equal,plus);
  assert.ok(Math.abs(rates.odd-1/plus)<1e-12);
  assert.throws(()=>collisionRates({collision:'trt',lambda:-1},plus));
  const result=[{},equal,{collision:'trt'}].map(solver=>{
    const {grid,config}=buildCase('dfg',10,{...solver,storage:'f64'});
    const sim=lattice(grid,config);
    for(let i=0;i<4;i++)sim.step();
    return sim.velocity;
  });
  const diff=v=>v.reduce((m,x,i)=>Math.max(m,Math.abs(x-result[0][i])),0);
  assert.ok(diff(result[1])<1e-12);
  assert.ok(diff(result[2])>1e-10);
  assert.notEqual(channel(.25).error,channel(.25,.25,{collision:'trt'}).error);
});
