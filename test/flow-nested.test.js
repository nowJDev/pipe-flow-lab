// 희소 타일 지도, 벽 소유권 및 국소 정련 단계의 실패와 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry } from 'three';
import { domain } from '../src/simulation/flow/domain.js';
import { logicalView } from '../src/simulation/flow/sparse.js';
import * as study from '../src/simulation/flow/tile-study.js';

const root=()=>domain(null,270,16);
const box=(id,x)=>({id,geometry:new BoxGeometry(.03,.03,.03).translate(x,0,0)});
const tiles=(...coords)=>coords.map(coord=>({coord}));

test('희소 주소는 빈 거리와 무관하고, 공유 고스트와 26방향의 주소가 하나다',()=>{
  const a=study.tileDirectory(tiles([0,0,0],[4,4,4]));
  const b=study.tileDirectory(tiles([200,200,200],[0,0,0]));
  assert.equal(a.bytes,b.bytes);
  assert.equal(a.slots,2*12**3);
  assert.equal(b.lookup(16,16,16),-1);
  assert.equal(b.lookup(1600,1600,1600),512);
  const c=study.tileDirectory(tiles([1,1,1],[0,0,0]));
  assert.equal(c.slots,2*12**3-4**3);
  assert.equal(c.lookup(8,8,8),512);
  assert.equal(c.lookup(-2,-2,-2)>=1024,true);
  assert.throws(()=>study.tileDirectory(tiles([0,0,0],[0,0,0])),/중복/);
});

test('총 메모리와 개별 바인딩을 별도 검사하고 정수 넘침을 거절한다',()=>{
  const plan={levels:[{d:32,slots:3000,bytes:3000,hits:10}],hostLive:400,gpuLive:700};
  const p=study.estimatePlanBytes(plan);
  assert.ok(p.hostBytes>0&&p.gpuBytes>0);
  assert.ok(study.estimatePlanBytes(plan,{hostBudget:p.hostBytes,gpuBudget:p.gpuBytes}).fits);
  assert.match(study.estimatePlanBytes(plan,{gpuBudget:p.gpuBytes-1}).reason,/GPU/);
  assert.match(study.estimatePlanBytes(plan,{hostBudget:p.hostBytes-1}).reason,/호스트/);
  assert.match(study.estimatePlanBytes(plan,{maxStorageBufferBindingSize:32}).reason,/바인딩/);
  assert.throws(()=>study.estimatePlanBytes({levels:[{d:32,slots:2**32}]}),/주소/);
});

test('희소 격자의 작은 밀도 차이를 1 근처에서 다시 빼지 않는다',async()=>{
  const data={grid:{size:1,packed:{logical:{size:2},map:Int32Array.of(-1,0)}},
    rho:Float32Array.of(1),velocity:new Float32Array(3),deltaRho:Float32Array.of(1e-9),read:async()=>{}};
  const view=logicalView(data);
  await view.read(false,true);
  assert.deepEqual([...view.deltaRho],[0,data.deltaRho[0]]);
});

test('두 개의 독립 벽을 128·256셀에 나누어 해석한다',()=>{
  const parts=[box('left',-.3),box('right',.3)];
  const grids=study.planOwnedBlocks(root(),parts,{left:128,right:256});
  assert.equal(grids.length,5);
  assert.ok(grids[3].ownsWalls&&grids[4].ownsWalls);
  assert.equal(grids[3].boundary.tree.parts[0].id,'left');
  assert.equal(grids[4].boundary.tree.parts[0].id,'right');
  assert.ok(grids[3].boundary.hitsById.left>0);
  assert.ok(grids[4].boundary.hitsById.right>0);
  assert.equal(grids.reduce((s,g)=>s+g.activeCells/g.D**3,0),96);
  assert.throws(()=>study.planOwnedBlocks(root(),[box('a',.03),box('b',0)],{a:128,b:256}),/전이층/);
});

test('벽 하중은 d² 면적과 하위 스텝 수를 함께 정규화한다',()=>{
  const level=d=>({grid:{D:d,ownsWalls:true},takeLoads:()=>Array(6).fill(d**2*(d/16))});
  const values=study.mergeLevelLoads([level(128),level(256)]);
  assert.deepEqual(values,Array(6).fill(2*256**2*(256/16)));
  assert.throws(()=>study.mergeLevelLoads([level(128),{grid:{D:256,ownsWalls:true}}]),/누락/);
});


test('512셀 후보를 256셀 전이층으로 닫고 부품 순서를 바꾸어도 소유권이 같다',()=>{
  const parts=[box('left',-.3),box('right',.3)], ownerD={left:128,right:512};
  const a=study.planOwnedBlocks(root(),parts,ownerD);
  const b=study.planOwnedBlocks(root(),[...parts].reverse(),ownerD);
  assert.deepEqual(a.map(g=>g.D),[16,32,64,128,256,512]);
  assert.deepEqual(a.map(g=>g.tiles?.map(t=>t.key)),b.map(g=>g.tiles?.map(t=>t.key)));
  assert.ok(a[4].tiles.every(t=>t.parent.startsWith('128,')));
  assert.ok(a[5].tiles.every(t=>t.parent.startsWith('256,')));
  assert.ok(a[5].tiles.every(t=>a[4].tiles.find(p=>p.key===t.parent).children.includes(t.key)));
  assert.throws(()=>study.planOwnedBlocks(root(),parts,ownerD,{budget:1}),/예산/);
  assert.throws(()=>study.planOwnedBlocks(root(),parts,{left:512,right:1024}),/오류/);
});


const sample=(id,y,areaD2=1)=>({id,partId:id,pointD:[0,y,0],normal:[1,0,0],areaD2});
const trial=(ids,values,d)=>({mode:'wall',angle:270,steps:2128,d,samples:ids,
  rows:[{values,valid:values.map(Number.isFinite),order:values.map(()=>2)}]});

test('정련 후보에서 결측과 면적 기여도, 국소 최댓값을 분리하고 순서에 무관하다',()=>{
  const points=[sample('car',.25,100),sample('mirror',-.25),sample('wheel',0)];
  const old=trial(points,[0,0,0],64),now=trial(points,[.02,.2,NaN],128);
  const a=study.errorFocus(root(),old,now,2);
  assert.equal(a.selected,2);
  assert.deepEqual(a.tiles,[[8,0,0],[8,64,0]]);
  const reversed=trial([...points].reverse(),[NaN,.2,.02],128);
  assert.deepEqual(study.errorFocus(root(),old,reversed,2),a);
  assert.throws(()=>study.errorFocus(root(),old,{...now,steps:5},2),/조건/);
});

test('벽 위치를 직접 덮는 계획과 12셀 바깥 완충 계획을 분리하고 한도 초과를 남긴다',()=>{
  const g=root(),p=sample('left',0);
  p.pointD=[-.31,0,0];
  g.boundary={tree:{parts:[box('left',-.3),box('right',.3)]}};
  const old=trial([p],[0],64),now=trial([p],[.03],128);
  const summary=study.studyRefinement(g,old,now,{maxD:512,limit:1});
  assert.equal(summary.levelAreas[512],1);
  assert.equal(summary.levels.at(-2).d,256);
  assert.equal(summary.levels.at(-1).d,512);
  assert.equal(summary.status,'incomparable');
  assert.match(summary.reason,/전이층/);
  assert.match(study.studyRefinement(g,old,now,{maxD:256,limit:1,limits:{gpuBudget:1}}).reason,/예산/);
});


test('후류만 세분화한 512셀의 하중 기준은 128셀 벽에서 계산한다',()=>{
  const grids=study.planOwnedBlocks(root(),[box('p',0)],{p:128},{wakeD:512});
  assert.equal(grids.at(-1).D,512);
  assert.equal(grids.at(-1).boundary,undefined);
  assert.equal(grids[3].D,128);
  assert.equal(grids[3].ownsWalls,true);
  const levels=grids.map(grid=>({grid,takeLoads:()=>Array(6).fill(1)}));
  assert.deepEqual(study.mergeLevelLoads(levels),Array(6).fill(64));
  assert.throws(()=>study.planOwnedBlocks(root(),[box('p',0)],{p:128},{wakeD:1024}),/후류/);
});


test('빈 부피가 큰 타일 계획은 논리 지도와 2겹 고스트 상한으로 사전 검사한다',()=>{
  const parts=[box('left',-.43),box('right',.43)];
  parts[0].geometry.translate(0,-.43,-.43);
  parts[1].geometry.translate(0,.43,.43);
  const g=study.planOwnedBlocks(root(),parts,{left:256,right:256});
  assert.ok(g[0].hostPlanBytes<768*2**20);
  assert.throws(()=>study.planOwnedBlocks(root(),parts,{left:256,right:256},{budget:g[0].hostPlanBytes-1}),/예산/);
});


test('겹치는 두 겹 고스트를 실제로 한 번만 세서 기하 예산에 반영한다',()=>{
  const g=study.planOwnedBlocks(root(),[box('p',0)],{p:256});
  for(const level of g.slice(1)) {
    const dir=study.tileDirectory(level.tiles);
    assert.equal(level.plannedSlots,dir.slots);
    assert.equal(level.plannedSlots,level.ghosts.length+level.tiles.length*512);
  }
});


test('대각선으로 긴 닫힌 부품의 AABB 빈 모서리를 정련하지 않는다',async()=>{
  const {tileCandidates}=await import('../src/simulation/flow/block-plan.js');
  const parts=[{id:'p',geometry:new BoxGeometry(.7,.035,.035).rotateY(.7)}];
  const base=tileCandidates(root(),parts,256).at(-1);
  const refined=tileCandidates(root(),parts,256,undefined,{p:256}).at(-1);
  assert.ok(refined.tiles.length<base.tiles.length/2);
  const g=study.planOwnedBlocks(root(),parts,{p:256}).at(-1);
  assert.ok(g.boundary.hitsById.p>0);
});


test('GPU 상향 요청을 256MiB로 제한하고 거절 시 새 어댑터에서 기존 한도로 재시도한다',async()=>{
  const {flowDevice}=await import('../src/simulation/flow/webgpu.js');
  const calls=[];
  const gpu={async requestAdapter(){
    const generation=calls.length;
    return {features:new Set(['timestamp-query']),limits:{maxBufferSize:2**30,maxStorageBufferBindingSize:2**29,
      maxStorageBuffersPerShaderStage:8,maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,
      maxComputeWorkgroupsPerDimension:65535},async requestDevice(opts){
        calls.push({generation,...opts});
        if(opts.requiredLimits) throw Error('상향 요청 거절');
        return 'default';
      }};
  }};
  assert.equal(await flowDevice(gpu,true),'default');
  assert.deepEqual(calls,[{generation:0,requiredFeatures:['timestamp-query'],
    requiredLimits:{maxBufferSize:2**28,maxStorageBufferBindingSize:2**28}},
    {generation:1,requiredFeatures:['timestamp-query']}]);
  await assert.rejects(flowDevice({requestAdapter:async()=>null}),/기본 격자/);
});


test('격자 중심에서 5셀 이내인 지점만으로 완충 타일을 결정한다',async()=>{
  const {tileCandidates}=await import('../src/simulation/flow/block-plan.js');
  const parts=[{id:'p',geometry:new BoxGeometry(6.25/256,.02,.02)}];
  const grid=tileCandidates(root(),parts,256,null,{p:256}).at(-1);
  assert.deepEqual(grid.a,[-8,-8,-8]);
  assert.deepEqual(grid.b,[8,8,8]);
  parts[0].geometry.translate(.5/256,0,0);
  assert.equal(tileCandidates(root(),parts,256,null,{p:256}).at(-1).b[0],16);
});

test('벽 정련은 큰 면적 오차와 국소 최댓값, 결측 및 연결 부품을 함께 보호한다',()=>{
  const parts=[box('body',-.3),box('door',-.27),box('fin',0),box('wing',.3),box('idle',.6)];
  const points=parts.map(({id},i)=>sample(id,i/30,id==='body'?100:1));
  const before=trial(points,[0,0,0,0,0],64);
  const after=trial(points,[.02,0,.2,NaN,0],128);
  const plan=study.wallOwners(root(),parts,before,after,256);
  assert.deepEqual(plan.owners,{body:256,door:256,fin:256,wing:256,idle:128});
  assert.equal(plan.byPart.wing.mae,null);
  assert.equal(plan.byPart.body.absolute,2);
  for(const shift of [0,.25,.5]){
    const g=study.planOwnedBlocks(domain(null,270,16,{shiftD:shift/128}),parts,plan.owners);
    assert.ok(g[3].boundary.hitsById.idle);
    assert.ok(g[4].boundary.hitsById.fin);
    assert.equal(g[4].shiftD,shift/128);
  }
});

test('정련 후보는 인접 두 격자의 벽면 오차와 면적, 하중, 계면 수지를 함께 검사한다',()=>{
  const row={mae:.008,coverage:.98,Cd:1,Cl:.01,interfaceBalance:[{remaining:[1e-8,0,0,0]}]};
  const candidate={...row,stable:true,wallStatus:'pass',mae:.005};
  assert.equal(study.acceptRefinement(row,candidate),true);
  for(const change of [{mae:.009},{coverage:.97},{Cl:.011},{Cd:1.02},{stable:false},
    {interfaceBalance:[{remaining:[.0001,0,0,0]}]},{wallStatus:'incomparable'}]){
    assert.equal(study.acceptRefinement(row,{...candidate,...change}),false);
  }
});
