// D3Q19 검증 경로의 face 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCase,inlet} from '../src/simulation/flow/benchmarks.js';
import {lattice} from '../src/simulation/flow/lbm.js';
test('동일 물리 시간과 입구 면 속도 복원',()=>{
  const {grid,config}=buildCase('dfg',10,{uLat:.02,inletRule:'face'});
  assert.equal(config.period,80);
  assert.equal(config.conditions.levels[0].dtS,.001);
  assert.equal(config.conditions.uLat,.02);
  config.ramp=1;
  const sim=lattice(grid,config);sim.step();
  for(let y=0;y<grid.ny;y++){
    const k=grid.index(0,y,0);
    assert.ok(Math.abs((sim.velocity[3*k]+sim.velocity[3*k+3])/2-.02*inlet(y,grid.ny))<1e-14);
  }
  assert.throws(()=>buildCase('dfg',10,{uLat:0}));
});
