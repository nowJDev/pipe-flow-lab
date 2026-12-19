// DFG 채널의 고정 좌표와 경계 복원, 압력 환산과 단위 폭을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCase, pressureDrop, inlet } from '../src/simulation/flow/benchmarks.js';
import { planLinks } from '../src/simulation/flow/lbm.js';
test('DFG 2D-1의 편심 원통과 채널',()=>{
  for(const d of [10,20,40]){
    const {grid:g,config}=buildCase('dfg',d);
    assert.deepEqual([g.nx,g.ny,g.nz],[22*d+2,41*d/10,1]);
    assert.equal(config.conditions.reference.areaOverD2,1/d);
    assert.equal(g.solid[g.index(2*d,2*d,0)],1);
    assert.equal(g.solid[g.index(2*d,2*d+d/2,0)],0);
    const avg=Array.from({length:g.ny},(_,y)=>inlet(y,g.ny)).reduce((a,b)=>a+b)/g.ny;
    assert.ok(Math.abs(avg-1)<.0003);
    const rho=new Float64Array(g.size).fill(1);
    for(let i=0;i<rho.length;i++) if(i%g.nx<2*d)rho[i]+=.012;
    assert.ok(Math.abs(pressureDrop(g,rho)-.1)<1e-10);
    if(d===10) {
      const {links}=planLinks(g), k=g.index(4,0,0);
      assert.equal(links[19*k+5],19*k+5);
      assert.equal(links[19*k+7],19*k+8);
    }
  }
});
