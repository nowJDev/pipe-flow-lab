// 제조 압력장과 희소 격자의 결측·저차 대체를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wallWeights, wallStencil } from '../src/simulation/flow/wall-pressure.js';
import { domain } from '../src/simulation/flow/domain.js';
import { surfaceStudy } from '../src/simulation/flow/surface-study.js';
import { U } from '../src/simulation/flow/lbm.js';
import { PlaneGeometry } from 'three';

const points=[];
for(const x of [-1,0,1]) for(const y of [-1,0,1]) for(const z of [.3,1,2]) points.push([x,y,z]);

test('열 피벗 QR의 절편은 상수·선형·이차 제조장을 재현한다',()=>{
  const {weights,order}=wallWeights(points);
  assert.equal(order,2);
  for(const f of [()=>3,(x,y,z)=>3+x-2*y+5*z,(x,y,z)=>3+2*x*x-4*z*z+y*y+x*y+x*z+3*y*z]) {
    const approx=weights.reduce((sum,w,i)=>sum+w*f(...points[i]),0);
    assert.ok(Math.abs(approx-3)<1e-10);
  }
  const line=wallWeights([[1],[2],[3]]);
  assert.ok(Math.abs(line.weights[0]-3)<1e-10);
});

test('한 축의 층이 두 개면 일차로 내리고 일렬 표본만 있으면 결측이다',()=>{
  assert.equal(wallWeights(points.filter(p=>p[2]<2)).order,1);
  assert.equal(wallWeights([[0,0,1],[0,0,2],[0,0,3],[0,0,4]]),null);
  assert.equal(wallWeights([]),null);
});

test('얇은 판 건너편과 비활성·가려진 위치를 제외하고 논리 주소를 희소 주소로 변환한다',()=>{
  const grid=domain(null,270,8), map=new Int32Array(grid.size).fill(-1);
  grid.active=new Uint8Array(grid.size).fill(1);
  grid.hidden=new Uint8Array(grid.size);
  for(let i=0;i<map.length;i++) map[i]=map.length-1-i;
  const sample={pointD:[0,0,0],normal:[0,0,1],partId:'plate'};
  grid.hidden[grid.index(16,16,16)]=1;
  grid.active[grid.index(15,15,16)]=0;
  const level={grid,packed:{map}};
  const {indices,addresses}=wallStencil(level,sample);
  indices.forEach((j,i)=>{
    assert.ok(!grid.hidden[j] && grid.active[j]);
    assert.ok(Math.floor(j/(grid.nx*grid.ny))>=16);
    assert.equal(addresses[i],map[j]);
  });
  grid.boundary={tree:{blocked:()=>true}};
  assert.equal(wallStencil(level,sample),null);
});

test('벽면 재구성은 동압으로 정규화하며 표시용 색 범위로 자르지 않는다',async()=>{
  const grid=domain(null,270,8), g=new PlaneGeometry(.1,.1);
  const rho=Float64Array.from({length:grid.size},(_,i)=>1+1.5*U**2*(3+grid.world(0,0,Math.floor(i/(grid.nx*grid.ny)))[2]));
  const args={surfaceMode:'wall',steps:100};
  const {record,Cp}=await surfaceStudy({grid,rho},g,args);
  assert.ok(Cp.every(v=>v===3));
  const repeated=await surfaceStudy({grid,rho},g,{...args,previous:record});
  assert.equal(repeated.summary.status,'incomparable');
  const fine=domain(null,270,16), constant=new Float64Array(fine.size).fill(1+4.5*U**2);
  const {summary}=await surfaceStudy({grid:fine,rho:constant},g,{...args,previous:record});
  assert.equal(summary.status,'pass');
  assert.equal(summary.orderCounts[2],summary.count);
  assert.equal(summary.gpu.used,false);
});
