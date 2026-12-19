// 국소 격자의 개별 미러 교점, 공통 표본과 재시작 기준을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { domain } from '../src/simulation/flow/domain.js';
import { buildParts } from '../src/simulation/flow/models.js';
import { planBlocks } from '../src/simulation/flow/blocks.js';
import { buildBoundary, meshIndex } from '../src/simulation/flow/mesh-boundary.js';
import { inspectShape, compareResolution, schedule, flowRefinement } from '../src/simulation/flow/adaptive.js';

test('그룹 합계에 가려진 45° 미러 누락과 270° 저표본을 검사하고 비활성 미러는 무시한다',()=>{
  const envelope=buildParts('car');
  const check=(angle,d,enabled)=>{
    const g=planBlocks(domain(null,angle,16),envelope,d).at(-1);
    const b=buildBoundary(meshIndex(buildParts('car',enabled)),g);
    return {g,b,result:inspectShape(g)};
  };
  const a=check(45,16,['mirror']), b=check(270,16,['mirror']), c=check(45,32,['mirror']), off=check(45,32,[]);
  assert.deepEqual(a.result.missing,['mirror0','mirror2']);
  assert.equal(a.b.counts.mirror,16);
  assert.equal(b.result.low.length,4);
  assert.equal(c.b.hitsById.mirror0,5);
  assert.deepEqual(c.g.origin,off.g.origin);
  assert.deepEqual(c.g.extent,off.g.extent);
  assert.equal('mirror0' in off.b.hitsById,false);
  assert.deepEqual(c.result.missing,[]);
});
test('요청 목록은 자동 세분화와 수동 복구를 구분한다',()=>{
  assert.deepEqual(schedule('adaptive',128),[16,32,64,128]);
  assert.deepEqual(schedule('fixed',256),[256,128,64,32]);
  assert.throws(()=>schedule('adaptive',256));
  assert.throws(()=>schedule('fixed',65));
});
test('안정된 같은 시각의 하중과 공통 표면·후류만 비교한다',()=>{
  const a={d:32,steps:2128,stable:true,Cd:1,Cl:.02,cp:[3,NaN,2],wake:[.98,.95]};
  const b={...a,d:64,cp:[NaN,0,2.01],Cl:.0201,wake:[.97,.95]};
  const diff=compareResolution(a,b);
  assert.equal(diff.pass,true);
  assert.equal(diff.common,1);
  assert.ok(Math.abs(diff.wakeMAE-.005)<1e-8);
  for(const change of [{cp:[NaN,0,NaN]},{Cd:1.02},{Cl:.03},{stable:false},{steps:2130},{cp:[3.1,0,2]}])
    assert.equal(compareResolution(a,{...b,...change}).pass,false);
});

test('유동장 중앙차분은 고스트를 제외하고 상위 블록과 이웃에 한 번 쓸 배치를 만든다',()=>{
  const plan=focus=>planBlocks(domain(null,270,16),[],32,{focus}).at(-1);
  const g=plan(),rho=new Float32Array(g.size).fill(1),velocity=new Float32Array(3*g.size);
  rho[g.index(g.nx-2,5,5)]=2;
  assert.equal(flowRefinement({grid:g,rho,velocity}).selected,0);
  const k=g.index(g.nx-5,9,9);
  rho[k]+=1e-4;
  velocity[3*k+1]=.01;
  const focus=flowRefinement({grid:g,rho,velocity});
  assert.ok(focus.candidates>0 && focus.selected>0 && focus.peaks.every(v=>v>0));
  assert.equal(focus.d,32);
  const expanded=plan(focus);
  assert.ok(expanded.nx>g.nx);
  assert.ok(expanded.origin.every(v=>v>=4));
  assert.equal(flowRefinement({grid:g,rho,velocity},0).selected,0);
  assert.deepEqual(plan(focus).extent,expanded.extent);
  const other={...focus,lo:focus.lo.map(v=>v-8)};
  const pair=plan([focus,other]);
  assert.ok(pair.extent.every((e,i)=>e>=expanded.extent[i]+4));
  assert.deepEqual(pair.origin,plan([other,focus]).origin);
});
