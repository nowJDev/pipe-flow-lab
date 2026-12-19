// 분리된 타일의 소유권·대각선 이동·부모 경계와 예산을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry } from 'three';
import { domain } from '../src/simulation/flow/domain.js';
import { planBlocks,levelsAt } from '../src/simulation/flow/blocks.js';
import { packLocal } from '../src/simulation/flow/sparse.js';
import { buildBoundary,meshIndex } from '../src/simulation/flow/mesh-boundary.js';
import { directions } from '../src/simulation/flow/lbm.js';

const parts=[-.375,.375].map((x,j)=>({id:'p'+j,geometry:new BoxGeometry(.08,.08,.08).translate(x,0,0)}));
const plan=(options={},p=parts)=>planBlocks(domain(null,270,16),p,64,{blockMode:'tiles',...options});

test('분리된 두 물체 사이의 빈 공간은 부모가 소유하며 모든 벽은 최세밀 격자에 남는다',()=>{
  const grids=plan(),fine=grids.at(-1);
  assert.ok(levelsAt(grids,[0,0,0]).D<64);
  assert.equal(levelsAt(grids,[.375,0,0]).D,64);
  assert.equal(grids.reduce((s,g)=>s+g.activeCells/g.D**3,0),96);
  assert.ok(fine.tiles.length<fine.candidates);
  assert.equal(fine.activeCells,fine.tiles.length*512);
  assert.equal(new Set(fine.ghosts).size,fine.ghosts.length);
  for(const tile of fine.tiles) {
    const parent=grids[1].tiles.find(t=>t.key===tile.parent);
    assert.ok(parent.children.includes(tile.key));
    assert.ok(tile.neighbors.length>0);
  }
  const b=buildBoundary(meshIndex(parts),fine);
  assert.ok(b.q.length>0);
  for(let k=0;k<fine.size;k++) if(b.offsets[k]!==b.offsets[k+1]) assert.equal(fine.active[k],1);
  const packed=packLocal(fine,null,{conditions:{requestLoads:true,reference:{originD:[0,0,0]}}});
  assert.equal(packed.packed.loadData.length,b.q.length*9);
});

test('타일 배치 순서와 무관하게 이웃과 공유 고스트의 19개 주소를 한 번씩 보존한다',()=>{
  const a={d:64,selected:2,tiles:[[0,0,0],[8,0,0]]},b={d:64,selected:1,tiles:[[0,8,0]]};
  const grids=plan({planEpoch:1,focus:[a,b]}),g=grids.at(-1);
  const reversed=plan({planEpoch:1,focus:[b,a,a]},[...parts].reverse()).at(-1);
  assert.equal(g.planEpoch,1);
  assert.deepEqual(g.tiles,reversed.tiles);
  assert.equal(levelsAt(grids,[.02,.02,.02]).D,64);
  const packed=packLocal(g,null,{}),{map,links}=packed.packed;
  for(let k=0;k<g.size;k++) if(g.active[k]) {
    const p=map[k];
    for(const [j,[x,y,z]] of directions.entries()){
      const s=x+g.nx*(y+g.ny*z),src=map[k-s];
      assert.ok(src>=0);
      assert.equal(links[p]?links[links[p]+j]:p-s+j*packed.size,src+j*packed.size);
    }
  }
  const owners=[];
  for(let i=0;i<g.faces.length;i+=4) owners.push(g.faces[i]);
  assert.ok(new Set(owners).size<owners.length);
  assert.deepEqual(owners,[...owners].sort((a,b)=>a-b));
  for(const [i,grid] of grids.entries()) if(i){
    const parent=grids[i-1];
    for(let j=0;j<grid.faces.length;j+=4) assert.equal(parent.active[grid.faces[j]],1);
    for(let j=0;j<grid.covered.length;j+=2) assert.equal(parent.active[grid.covered[j]],0);
  }
});

test('필수 블록 예산과 여유가 부족하면 슬롯을 만들기 전에 거절한다',()=>{
  const grids=plan(),bytes=grids[0].hostPlanBytes;
  assert.ok(bytes>0);
  assert.throws(()=>plan({budget:bytes-1}),/예산/);
  assert.equal(plan({budget:bytes})[0].hostPlanBytes,bytes);
  assert.throws(()=>plan({focus:{d:64,selected:1,tiles:[[128,128,128]]}}),/여유/);
  assert.throws(()=>plan({blockMode:'invalid'}),/블록/);
});

test('다중 블록의 필수 압축과 선택형 고체 제거를 독립적으로 적용한다',()=>{
  const g=plan().at(-1);
  buildBoundary(meshIndex(parts),g);
  const full=packLocal(g,null,{sparse:false});
  const reduced=packLocal(g,null,{sparse:true});
  assert.equal(full.size,g.tiles.length*512+g.ghosts.length);
  assert.equal(full.size-reduced.size,g.solid.reduce((s,v)=>s+v,0));
  const k=g.boundary.offsets.findIndex(v=>v>0)-1;
  g.active[k]=0;
  assert.throws(()=>packLocal(g,null,{sparse:true}),/벽/);
});

test('간접 제출은 그룹 크기와 장치 한도를 적용하고 빈 목록을 거절한다',async()=>{
  const {dispatchArgs}=await import('../src/simulation/flow/policy.js');
  const limits={maxComputeInvocationsPerWorkgroup:128,maxComputeWorkgroupSizeX:128,maxComputeWorkgroupsPerDimension:2};
  assert.deepEqual(dispatchArgs(limits,65,64),new Uint32Array([2,1,1]));
  for(const [n,w] of [[0,128],[129,64],[12,256],[-1,64],[10,32]]) assert.throws(()=>dispatchArgs(limits,n,w));
});

test('검사 슬롯 두 개가 모두 읽는 중이면 대기하고 취소 후 늦은 결과를 버린다',async()=>{
  const {readSlots}=await import('../src/simulation/flow/read-slots.js');
  const slots=readSlots(7,2,true);
  const first=await slots.acquire(10,true);
  const second=await slots.acquire(20,false);
  assert.notEqual(first.index,second.index);
  assert.equal(second.jobId,7);
  assert.equal(second.planEpoch,2);
  let next;
  const wait=slots.acquire(30,false).then(t=>next=t);
  await Promise.resolve();
  assert.equal(next,undefined);
  slots.release(first);
  await wait;
  assert.equal(next.index,first.index);
  assert.equal(next.step,30);
  assert.throws(()=>slots.assert(first),/만료/);
  slots.cancel('장치 손실');
  assert.throws(()=>slots.assert(next),/장치 손실/);
  await assert.rejects(slots.acquire(40,false),/장치 손실/);
});

test('지원하지 않는 분포와 GPU 예산 부족은 장치 자원 할당 전에 거절한다',async()=>{
  const {multigrid}=await import('../src/simulation/flow/multigrid.js');
  const limits={maxBufferSize:256*2**20,maxStorageBufferBindingSize:128*2**20,
    maxStorageBuffersPerShaderStage:8,maxComputeInvocationsPerWorkgroup:128,
    minUniformBufferOffsetAlignment:256,maxComputeWorkgroupSizeX:128,maxComputeWorkgroupsPerDimension:65535};
  const start=cfg=>multigrid({device:{limits}},plan(),{maxSteps:2,ramp:1,...cfg});
  await assert.rejects(start({solver:{population:'shifted'}}),/분포/);
  await assert.rejects(start({gpuBudget:1}),/예산/);
  await assert.rejects(start({dispatch:'unknown'}),/제출/);
});

test('블록 내 방향별 저장은 고스트와 512 미만 마지막 묶음의 주소까지 복원한다',()=>{
  const g=plan().at(-1);
  for(const sparse of [false,true]) {
    if(sparse) g.solid[g.tiles[0].slot]=1;
    const {size,packed:{map,links}}=packLocal(g,null,{layout:'block',sparse});
    const addr=(p,j)=>Math.floor(p/512)*19*512+j*Math.min(512,size-(p&~511))+(p%512);
    if(!sparse) for(const [i,t] of g.tiles.entries()) assert.equal(map[t.slot],i*512);
    for(let k=0;k<g.size;k++) if(g.active[k]&&!g.solid[k]) {
      const p=map[k];
      for(const [j,[x,y,z]] of directions.entries()) {
        const t=k-x-g.nx*(y+g.ny*z);
        if(g.solid[t]) continue;
        const actual=links[p]?links[links[p]+j]:addr(p,j)-x-8*y-64*z;
        assert.equal(actual,addr(map[t],j));
      }
    }
  }
});

test('사용자 정의 풍동이 타일의 부모 보간 범위보다 작으면 거절한다',()=>{
  const root=domain(null,270,16,{dims:[8,8,8],offset:[28,28,28]});
  assert.throws(()=>planBlocks(root,parts,32,{blockMode:'tiles'}),/여유/);
});

test('이미 벽으로 확보한 타일은 압력 정련 예산을 소모하지 않는다',()=>{
  const fine=plan().at(-1),existing=fine.tiles[0].coord.map(k=>k*8);
  const focus={d:64,tiles:[existing],reserve:[[0,0,0],[0,8,0]],selected:1};
  const next=plan({focus}).at(-1);
  assert.equal(next.tiles.length,fine.tiles.length+1);
  assert.equal(next.extraTiles.length,1);
  assert.deepEqual(next.extraTiles[0],[0,0,0]);
});
