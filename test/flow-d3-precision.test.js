// D3Q19 검증 경로의 precision 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCase} from '../src/simulation/flow/benchmarks.js';
import {lattice} from '../src/simulation/flow/lbm.js';

test('분포 저장과 벽 교점 정밀도를 따로 선택한다',()=>{
  const [a,b,c]=['f64','f64q32','mixed'].map(storage=>{
    const {grid,config}=buildCase('dfg',10,{storage});
    const sim=lattice(grid,config);
    sim.step();
    return {q:grid.boundary.q,sim};
  });
  assert.ok(a.q instanceof Float64Array);
  assert.ok(b.q instanceof Float32Array);
  assert.deepEqual(b.q,c.q);
  assert.ok(a.q.some((v,i)=>v!==b.q[i]));
  assert.equal(a.sim.storageBytes,8);
  assert.equal(b.sim.storageBytes,8);
  assert.equal(c.sim.storageBytes,4);
  assert.equal(b.sim.allocatedBytes-c.sim.allocatedBytes,c.sim.grid.size*19*2*4);
  assert.ok(a.sim.allocatedBytes>b.sim.allocatedBytes);
  assert.notEqual(b.sim.rho[1],c.sim.rho[1]);
  assert.throws(()=>buildCase('dfg',10,{storage:'none'}));
});
