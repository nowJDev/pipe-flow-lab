// 삼각형이 셀 중심 사이를 지날 때와 중첩될 때의 기하 경계를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, PlaneGeometry } from 'three';
import { planBlocks } from '../src/simulation/flow/blocks.js';
import { planLinks } from '../src/simulation/flow/lbm.js';
import { domain } from '../src/simulation/flow/domain.js';
import { buildParts } from '../src/simulation/flow/models.js';
import { meshIndex, buildBoundary, cellSurface } from '../src/simulation/flow/mesh-boundary.js';

const box = (width, x, id = 'test') => ({ id, kind: 'solid', geometry: new BoxGeometry(width, 0.5, 0.5).translate(x,0,0) });
test('두 셀 사이의 얇은 벽에서 서로 다른 첫 교점을 찾는다', () => {
  const grid = domain(null,270,8);
  const b = buildBoundary(meshIndex([box(0.15/8,-0.225/8)]), grid);
  const k = grid.index(15,15,15);
  assert.equal(grid.solid[k]+grid.solid[k+1],0);
  assert.ok(Math.abs(b.distance(k,1)-0.2)<1e-6);
  assert.ok(Math.abs(b.distance(k+1,2)-0.65)<1e-6);
  assert.ok(Math.abs(b.distance(k,7)-0.2)<1e-6);
});
test('내부 상자의 면은 노출되지 않고 열린 메시와 뒤집힌 면은 거부한다', () => {
  const b = buildBoundary(meshIndex([box(.5,0),{ id:'inner',kind:'solid',geometry:new BoxGeometry(.2,.2,.2) }]), domain(null,270));
  assert.equal(b.counts.inner,0);
  assert.throws(()=>meshIndex([{id:'open',kind:'solid',geometry:new PlaneGeometry()}]), /open/);
  const broken = box(.2,0);
  broken.geometry.index.array.reverse();
  assert.throws(()=>meshIndex([broken]),/test/);
});
test('16셀과 24셀에서 양쪽 차량 미러와 스포일러, 항공기 지지대를 검출한다', () => {
  for(const id of ['car','plane']){
    const tree=meshIndex(buildParts(id));
    for(const d of [16,24]) for(const deg of [270,45]){
      const b=buildBoundary(tree,domain(null,deg,d));
      assert.ok(b.q.every(v=>v>0&&v<=1));
      for(const part of id==='car'?['mirror','spoiler']:['pylon']){
        assert.ok(b.counts[part]>0,JSON.stringify({id,d,deg,counts:b.counts}));
      }
    }
  }
});
test('셀 중심의 닫힌 벽과 양면 판의 교점과 표면 거리 부호를 보존한다', () => {
  const grid=domain(null,270,8);
  const tree=meshIndex([box(.25,.0625)]);
  const b=buildBoundary(tree,grid);
  const k=grid.index(15,15,15);
  assert.equal(grid.solid[k],1);
  assert.equal(b.distance(k-1,1),1);
  assert.equal(b.distance(k+3,2),1);
  assert.ok(cellSurface(tree,grid,15,15,15).intersects);
  assert.ok(cellSurface(tree,grid,16,15,15).distance<0);
  const plate=new PlaneGeometry(1,1).rotateY(Math.PI/2).translate(-.0625,0,0);
  const wall=buildBoundary(meshIndex([{id:'plate',kind:'sheet',geometry:plate}]),grid);
  assert.equal(wall.distance(k,2),.5);
  const t=wall.directions.indexOf(2,wall.offsets[k]);
  assert.ok(t<wall.offsets[k+1]);
  assert.equal(wall.qGeom[t],0);
  assert.equal(wall.distance(k-1,1),1);
  assert.ok(wall.fallback>0);
});
test('45도 비행기 국소 128셀에서 동체 이음매를 지나는 대각선을 놓치지 않는다',()=>{
  const parts=buildParts('plane');
  const g=planBlocks(domain(null,45,16),parts,128).at(-1);
  const b=buildBoundary(meshIndex(parts),g);
  const point=g.local(-.4916601837937713,-.03515625,0).map(Math.round);
  assert.ok(Math.abs(b.distance(g.index(...point),12)-.36687376584)<1e-6);
  assert.doesNotThrow(()=>planLinks(g,true,true));
});
