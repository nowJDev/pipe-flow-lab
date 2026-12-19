// D3Q19 검증 경로의 wall 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCase} from '../src/simulation/flow/benchmarks.js';
import {planLinks} from '../src/simulation/flow/lbm.js';
import {loadPlan} from '../src/simulation/flow/loads.js';
import {stencil,returning} from '../src/simulation/flow/wall.js';

test('2차 보간이 다항식을 재현하고 이웃 결측 때 한 단계씩 낮아진다',()=>{
  for(const q of [.1,.25,.49999]){
    const t=1-2*q;
    const table=stencil(q,0,1,2,3,'quadratic');
    for(const p of [0,1,2])assert.ok(Math.abs(returning([0**p,1,2**p],table,0,true)-t**p)<1e-12);
    assert.equal(returning([1,3],stencil(q,0,1,null,3,'quadratic'),0,true),3+2*q*(1-3));
    assert.equal(returning([1],stencil(q,0,null,null,3,'quadratic'),0,true),1);
  }
  for(const q of [.5,.75])assert.equal(returning([1,3],stencil(q,0,null,null,1,'quadratic'),0,true),3+.5/q*(1-3));
});

test('이동과 힘의 2차 반사 계획이 모든 DFG 교점에서 일치한다',()=>{
  const {grid}=buildCase('dfg',10,{wallRule:'quadratic'});
  const {links,wall}=planLinks(grid), data=loadPlan(grid,[2,2,0]).data;
  let row=0,extended=0;
  const b=grid.boundary;
  for(let k=0;k<grid.size;k++)for(let i=b.offsets[k];i<b.offsets[k+1];i++){
    const d=b.directions[i],j=~links[k*19+(d%2?d+1:d-1)];
    assert.deepEqual(Array.from(wall.slice(j,j+5)),Array.from(data.slice(row,row+5)));
    if(wall[j+4]!==0)extended++;
    row+=11;
  }
  assert.ok(extended>0);
  assert.equal(grid.boundary.interpolation.quadratic,extended);
  assert.equal(grid.boundary.fallback,0);
  assert.equal(row,data.length);
});
