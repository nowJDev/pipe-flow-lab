// 희소 슬롯과 원래 직육면체의 압축 주소 및 벽 반사, 블록 교환을 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { domain } from '../src/simulation/flow/domain.js';
import { buildParts } from '../src/simulation/flow/models.js';
import { planBlocks } from '../src/simulation/flow/blocks.js';
import { buildBoundary, meshIndex } from '../src/simulation/flow/mesh-boundary.js';
import { directions,planLinks } from '../src/simulation/flow/lbm.js';
import { loadPlan } from '../src/simulation/flow/loads.js';
import { selectExchange } from '../src/simulation/flow/coupling.js';
import { packLocal, compressedBytes } from '../src/simulation/flow/sparse.js';

test('국소 격자에서 대각 주소, 반사 가중치 및 벽 힘을 압축 전과 동일하게 복원한다',()=>{
  const parts=buildParts('car');
  const gs=planBlocks(domain(null,270,16),parts,64);
  const g=gs.at(-1);
  buildBoundary(meshIndex(parts),g);
  const cfg={conditions:{requestLoads:true,reference:{originD:[0,0,0]}}};
  const packed=packLocal(g,null,cfg);
  assert.ok(packed.size<g.size);
  assert.ok(compressedBytes(packed)<0);
  const {links:a}=planLinks(g,true,true);
  const {map,links:b,loadData}=packed.packed;
  const address=value=>Math.floor(value/g.size)*packed.size+map[value%g.size];
  const loads=loadPlan(g,[0,0,0],true).data;
  const ids=new Uint32Array(loads.buffer), compact=new Uint32Array(loadData.buffer);
  for(let j=0;j<ids.length;j+=9) {
    assert.equal(compact[j],address(ids[j]));
    assert.equal(compact[j+1],address(ids[j+1]));
    assert.deepEqual(compact.slice(j+2,j+9),ids.slice(j+2,j+9));
  }
  for(let k=0;k<g.size;k++) {
    if(!g.active[k]||g.solid[k])continue;
    const p=map[k];
    assert.ok(p>=0);
    for(let i=0;i<19;i++) {
      const [x,y,z]=directions[i], stride=x+g.nx*(y+g.ny*z);
      const ia=a[k]?a[a[k]+i]:k-stride+i*g.size;
      const ib=b[p]?b[b[p]+i]:p-stride+i*packed.size;
      if(ia<0x80000000) assert.equal(ib,address(ia));
      else {
        const j=ia&0x7fffffff,m=ib&0x7fffffff;
        assert.equal(b[m],address(a[j]));
        assert.equal(b[m+1],address(a[j+1]));
        assert.equal(b[m+2],a[j+2]);
      }
    }
  }
});

test('자식 동기화에 필요한 두 층과 부모 고스트를 모두 남긴다',()=>{
  const gs=planBlocks(domain(null,45,16),buildParts('car'),128);
  const parent=gs[2],child=gs[3], p=packLocal(parent,child,{});
  assert.ok(p.size<parent.size);
  for(const k of parent.ghosts) assert.ok(p.packed.map[k]>=0);
  for(let j=0;j<child.covered.length;j+=2) assert.ok(p.packed.map[child.covered[j]]>=0);
  assert.equal(p.active.reduce((a,x)=>a+x),parent.activeCells);
  assert.throws(()=>planBlocks(domain(null,45,16),buildParts('car'),256,{budget:768*2**20}),/예산/);
});

test('조밀 및 희소 교환 파이프라인을 별도로 준비하고 재사용한다',async()=>{
  const context={};
  const build=async(device,variant,sparse)=>({variant,sparse});
  const dense=await selectExchange(context,'specialized',build);
  const compact=await selectExchange(context,'specialized',build,true);
  assert.equal(compact.sparse,true);
  assert.notEqual(dense,compact);
  assert.equal(await selectExchange(context,'specialized',build),dense);
});

test('장치가 실제 메모리 할당을 거부한 경우만 선택 타일을 재계획한다',async()=>{
  const {checkAllocation}=await import('../src/simulation/flow/webgpu.js');
  const {reduceOptionalTiles}=await import('../src/simulation/flow/tile-study.js');
  const plan={d:256,selected:8};
  assert.throws(()=>checkAllocation([{message:'oom'},null]),e=>reduceOptionalTiles(plan,e)?.selected===4);
  assert.throws(()=>checkAllocation([null,{message:'validation'}]),e=>e.message==='validation'&&!reduceOptionalTiles(plan,e));
  assert.throws(()=>checkAllocation([{message:'oom'},null],'lost'),e=>e.message==='lost'&&!reduceOptionalTiles(plan,e));
});
