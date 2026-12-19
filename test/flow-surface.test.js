// 해석 표본 면적과 부품 소유, 공통 거리 압력 비교를 검증한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaneGeometry } from 'three';
import { modelGeometry, buildParts } from '../src/simulation/flow/models.js';
import { meshIndex, buildBoundary } from '../src/simulation/flow/mesh-boundary.js';
import { surfaceSamples, projectSurface } from '../src/simulation/flow/surface-samples.js';
import { domain } from '../src/simulation/flow/domain.js';
import { U } from '../src/simulation/flow/lbm.js';
import { surface } from '../src/simulation/flow/sample.js';
import { surfaceStudy, compareSurfaces } from '../src/simulation/flow/surface-study.js';

function plate() {
  const g=new PlaneGeometry(.5,.5);
  g.userData.ranges=[{id:'plate',first:0,count:2,start:0,end:4,kind:'sheet'}];
  return g;
}

test('판의 양면은 별도 ID로 적분하고 삼각형 순서에 의존하지 않는다',()=>{
  const g=plate(), plan=surfaceSamples(g);
  assert.equal(plan.areaD2,.5);
  assert.ok(plan.samples.length>4);
  assert.equal(new Set(plan.samples.map(p=>p.id)).size,plan.samples.length);
  for(const side of [-1,1]) {
    const rows=plan.samples.filter(p=>p.side===side);
    assert.equal(rows.reduce((s,p)=>s+p.areaD2,0),.25);
    assert.ok(rows.every(p=>p.normal[2]===side));
  }
  const idx=g.index.array;
  g.setIndex([...idx.slice(3),...idx.slice(0,3)]);
  const map=plan=>new Map(plan.samples.map(p=>[p.id,p.pointD]));
  assert.deepEqual(map(plan),map(surfaceSamples(g)));
  const cp=Float64Array.from(plan.samples,p=>p.side);
  const out=projectSurface(g,plan.samples,cp,Uint8Array.from(cp,x=>x>0));
  assert.deepEqual([...out.Cp],[1,1,1,1]);
  out.Cp.fill(0);
  assert.ok(cp[0]!==0);
});

test('스포일러 윗판의 렌더 정점이 모두 결측이어도 삼각형 노출 면적에서 압력을 읽는다',async()=>{
  const enabled=['mirror','spoiler'];
  const g=modelGeometry('car',enabled), tree=meshIndex(buildParts('car',enabled));
  const grid=domain(null,45,64,{dims:[96,64,96],offset:[80,96,80]});
  const sim={grid,rho:new Float32Array(grid.size).fill(1)};
  const {start,end}=g.userData.ranges.at(-1);
  assert.equal(buildBoundary(tree,grid).hitsById.spoiler4,946);
  assert.equal(surface(sim,g).surfaceValid.slice(start,end).some(Boolean),false);
  const {summary,surfaceValid}=await surfaceStudy(sim,g,{surfaceMode:'offset',steps:1,distancesOverD:[.75/64]});
  const p=summary.byPart.spoiler4;
  assert.ok(p.valid>0);
  assert.ok(surfaceValid.slice(start,end).some(Boolean));
  assert.ok(p.exposed>24);
  assert.ok(p.areaD2>0 && p.buriedAreaD2>0);
  assert.ok(Math.abs(p.areaD2+p.buriedAreaD2+p.uncertainAreaD2-p.requestedAreaD2)<1e-11);
});

function linear(D) {
  const grid=domain(null,270,D,{dims:[76,76,16],offset:[2*D-38,2*D-38,2*D-8]});
  const rho=Float64Array.from({length:grid.size},(_,i)=>1+1.5*U**2*(.4+grid.world(0,0,Math.floor(i/(76*76)))[2]));
  return {grid,rho};
}
const options={surfaceMode:'offset',steps:128,distancesOverD:[.75/64,1/64,1.25/64]};

test('공통 거리에서 격자와 ID 순서가 달라도 선형장을 재현한다',async()=>{
  const g=plate(), coarse=await surfaceStudy(linear(64),g,options);
  g.setIndex([...g.index.array.slice(3),...g.index.array.slice(0,3)]);
  const fine=await surfaceStudy(linear(128),g,{...options,previous:coarse.record});
  for(const p of fine.summary.perDistance) {
    assert.ok(p.mae<1e-10 && p.strict.mae<1e-10);
    assert.equal(p.coverage,1);
    assert.equal(p.commonAreaD2,.5);
    assert.equal(p.status,'diagnostic');
  }
  assert.equal(compareSurfaces(coarse.record,{...fine.record,steps:129}).mae,null);
  const sample=fine.record.samples[0];
  assert.ok(Math.abs(fine.record.rows[0].values[0]-(.4+sample.side*.75/64))<1e-10);
});

test('한 거리에서 경로가 막혀도 다른 거리 값으로 대체하지 않는다',async()=>{
  const sim=linear(64);
  sim.grid.boundary={tree:{blocked:(a,b)=>a[2]===0 && b[2]>.014}};
  const {record}=await surfaceStudy(sim,plate(),options);
  const {perDistance}=compareSurfaces(record,record);
  assert.equal(perDistance[0].coverage,1);
  assert.equal(perDistance[0].strict.coverage,.5);
  assert.equal(perDistance[1].coverage,.5);
  assert.equal(perDistance[1].status,'incomparable');
});

test('부품 비교는 공통 외피와 개별 면적 및 해상도 차이를 분리한다',async()=>{
  const {compareDepths}=await import('../scripts/compare-parts.js');
  const {record}=await surfaceStudy(linear(64),plate(),options);
  const rows=await compareDepths('car',45,[64,128],async(_,parts)=>({
    loads:{state:'stable',coefficients:{Cd:1,Cl:0,Cm:0}},links:{mirror:4},cp:[1],wake:[[1]],
    record:parts.length?record:{...record,samples:record.samples.slice(0,-1)},
  }));
  assert.ok(rows[0].surface.commonAreaD2<.5);
  assert.ok(rows[0].surface.currentOnlyAreaD2>0);
  assert.equal(rows[1].surfaceResolution.commonAreaD2,.5);
  assert.equal(rows[1].surfaceResolution.mae,0);
});

test('면적 가중 편향과 백분위는 표본 개수가 아닌 면적을 따르고 필수 부품 결측을 드러낸다',()=>{
  const samples=[.96,.04].map((areaD2,i)=>({id:String(i),partId:'p'+i,side:1,areaD2,pointD:[i,0,0],normal:[1,0,0]}));
  const record=(values,valid)=>({mode:'wall',sampleVersion:'test',steps:10,
    byPart:{p0:{},p1:{}},samples,rows:[{distanceOverD:0,values,valid,reasons:['','rank']}]});
  const prev=record([0,0],[1,1]), fine=record([-1,4],[1,1]);
  const comparison=compareSurfaces(prev,fine);
  assert.ok(Math.abs(comparison.mae-1.12)<1e-12);
  assert.ok(Math.abs(comparison.bias+.8)<1e-12);
  assert.equal(comparison.p95,1);
  fine.rows[0].valid[1]=0;
  const partial=compareSurfaces(prev,fine);
  assert.equal(partial.status,'incomparable');
  assert.match(partial.reason,/p1/);
  assert.equal(partial.invalidByReason.rank,1);
});

test('광선이 표면에 접해 판정할 수 없는 면적을 노출로 간주하지 않는다',()=>{
  const g=plate();
  const tree={parts:[{id:'plate',kind:'sheet'},{id:'solid'}],owners:[1],
    bvh:{raycast:()=>[{faceIndex:0,face:{normal:{dot:()=>0}}}]}};
  const plan=surfaceSamples(g,tree);
  assert.equal(plan.byPart.plate.uncertainAreaD2,.5);
  assert.equal(plan.samples.length,0);
});
