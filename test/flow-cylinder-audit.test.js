// 원점 이동과 탐침을 함께 바꾼 DFG 및 원통 독립 하중 적분을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildD2Case} from '../src/simulation/flow/d2q9.js';
import {probe} from '../src/simulation/flow/observation.js';
import * as v from '../src/simulation/flow/validation.js';
import * as loads from '../src/simulation/flow/loads.js';

test('P65 원점 3개의 결합 탐침에서 고체를 통과시키지 않고 부분 시험 승격을 막는다',()=>{
  const axes=v.dfgExperiments({extended:true}).filter(e=>e.axis==='probeShift');
  assert.deepEqual(axes.map(e=>e.solver.originShift),[0,.25,.5]);
  for(const {solver} of axes){
    const {grid:g}=buildD2Case(20,solver);
    const at=k=>1+.0001*((k%g.nx-.5+solver.originShift)**2+(Math.floor(k/g.nx)+.5)**2);
    assert.ok(Math.abs(probe(g,at,.02,solver.probeRule)+.16*100/3)<1e-9);
    g.solid[g.index(28,38,0)]=1;
    assert.equal(probe(g,at,.02,solver.probeRule),null);
    assert.equal(v.auditDfgGrade([{d:20,status:'pass'}],'precision',solver).status,'incomparable');
  }
});
test('P66 일정 압력은 상쇄하고 전단을 분리하며 같은 호를 중복 적분하지 않는다',()=>{
  const s=Array.from({length:32},(_,id)=>{
    const a=id*Math.PI/16,x=Math.cos(a),y=Math.sin(a);
    return {id,normal:[x,y],ds:Math.PI/32,pressure:2,gradient:[y*y,-x*y]};
  });
  const c={rho:1,U:1,D:1,nu:1};
  const out=loads.integrateCylinderStress(s,c);
  assert.ok(Math.abs(out.Cl)<1e-12&&Math.abs(out.Cd-Math.PI)<1e-12);
  assert.ok(Math.abs(out.upper[1]+out.lower[1])<1e-12);
  assert.throws(()=>loads.integrateCylinderStress([...s,s[0]],c),/중복/);
  const {grid}=buildD2Case(20,{originShift:.5});
  const field={grid,rho:new Float64Array(grid.size).fill(1),velocity:new Float64Array(grid.size*3)};
  const rest=loads.cylinderStress(field,.02,.02);
  assert.ok(Math.hypot(rest.Cd,rest.Cl)<1e-10);
});
