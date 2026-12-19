// 벽의 양쪽 반사 분포와 독립적인 밀도·유선 표본을 검사한다.
import { channel } from '../src/simulation/flow/plates.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaneGeometry } from 'three';
import { reflect, lattice, opposite } from '../src/simulation/flow/lbm.js';
import { domain } from '../src/simulation/flow/domain.js';
import { meshIndex, buildBoundary } from '../src/simulation/flow/mesh-boundary.js';
import { buildParts, modelGeometry } from '../src/simulation/flow/models.js';
import { interpolate, streamlines, surface } from '../src/simulation/flow/sample.js';

test('선형 BFL은 뒤쪽 이웃이 없을 때만 반 셀로 대체한다',()=>{
  for(const [q,behind,value] of [[.25,.04,.08],[.5,.04,.12],[.75,.04,.1],[.25,undefined,.12]])
    assert.ok(Math.abs(reflect(q,.12,.06,behind)-value)<1e-10);
});
test('판을 사이에 둔 밀도와 유선이 섞이지 않는다',()=>{
  const g=domain(null,270);
  const plate=new PlaneGeometry(3,3).rotateY(Math.PI/2).translate(-.02,0,0);
  const b=buildBoundary(meshIndex([{kind:'sheet',id:'plate',geometry:plate}]),g);
  const sim=lattice(g);
  const k=g.index(15,15,15);
  for(let j=b.offsets[k];j<b.offsets[k+1];j++)
    assert.ok(sim.links[k*19+opposite[b.directions[j]]]<0);
  sim.rho[k+1]=10;
  assert.equal(interpolate(g,sim.rho,[15.3,15,15],1)[0],1);
  for(let i=0;i<g.size;i++) sim.velocity[3*i]=.065;
  const {linePositions:p,lineOffsets:o}=streamlines(sim);
  for(let i=0;i<o[36];i++) assert.ok(p[i*3]<-.0199);
});
test('벽과 만나지 않은 개별 부품에 주변 압력을 표시하지 않는다',()=>{
  const grid=domain(null,270,8);
  const b=buildBoundary(meshIndex(buildParts('car')),grid);
  const geo=modelGeometry('car',['mirror','spoiler']);
  const {surfaceValid}=surface({grid,rho:new Float32Array(grid.size).fill(1)},geo);
  const r=geo.userData.ranges.find(p=>p.id==='mirror1');
  assert.equal(b.hitsById[r.id],0);
  const indices=geo.index.array.subarray(r.first*3,(r.first+r.count)*3);
  assert.ok(indices.every(i=>!surfaceValid[i]));
});
test('유선 한 스텝의 끝에 정확히 걸친 판도 통과할 수 없다',()=>{
  const g=domain(null,270);
  const geometry=new PlaneGeometry(3,3).rotateY(Math.PI/2);
  buildBoundary(meshIndex([{kind:'sheet',id:'wall',geometry}]),g);
  const velocity=new Float32Array(g.size*3);
  for(let i=0;i<g.size;i++) velocity[3*i]=.065;
  const {linePositions:p,lineOffsets:o}=streamlines({grid:g,velocity});
  for(let j=0;j<o[36];j++) assert.ok(p[3*j]<0);
});
test('보간하는 이웃 중심에 놓인 판이 반대편 밀도를 차단한다',()=>{
  const g=domain(null,270);
  const geometry=new PlaneGeometry(3,3).rotateY(Math.PI/2).translate(-.0625,0,0);
  buildBoundary(meshIndex([{kind:'sheet',id:'wall',geometry}]),g);
  const rho=new Float32Array(g.size).fill(1);
  rho[g.index(15,15,15)]=10;
  assert.equal(interpolate(g,rho,[14.25,15,15],1)[0],1);
});

test('평판 채널의 속도 분포가 포물선 해에 근접한다',()=>{
  for(const q of [.25,.5,.75]) {
    const {error,imbalance}=channel(q,q);
    assert.ok(imbalance<=.01);
    assert.ok(error<.02, q+' '+error);
    if(q!==.5) assert.ok(error<channel(q,.5).error);
  }
});
