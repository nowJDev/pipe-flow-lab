// D3Q19 검증 경로의 moments 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {directions,weights,collisionStep} from '../src/simulation/flow/lbm.js';
import {basis} from '../src/simulation/flow/moments.js';
import {collisionRates} from '../src/simulation/flow/conditions.js';

test('19방향 기저 역변환·중복 순서 거절·보존·같은 완화율 BGK 환원',()=>{
  const {matrix,inverse}=basis(directions,weights);
  assert.equal(matrix.length,19);
  assert.throws(()=>basis([...directions.slice(1),directions[0]],weights));
  for(const [i,row] of inverse.entries())for(let j=0;j<19;j++)
    assert.ok(Math.abs(row.reduce((a,b,k)=>a+b*matrix[k][j],0)-Number(i===j))<1e-12);
  const v=Float64Array.from(weights,(_,i)=>Math.sin(i));
  const forced=v.slice();
  collisionStep(collisionRates({collision:'mrt'},.64))(v,forced);
  for(const row of matrix.slice(0,4))assert.ok(Math.abs(row.reduce((a,b,i)=>a+b*forced[i],0))<1e-12);
  const eq=collisionRates({collision:'mrt',rates:{bulk:1.25,third:1.25,fourth:1.25}},.8);
  const a=Float64Array.from(weights,()=>0);a[0]=-2;a[1]=1;a[2]=1;
  collisionStep(eq)(a,forced);
  for(const [i,x] of a.entries())assert.ok(Math.abs(forced[i]-1.25*x)<1e-12);
  assert.throws(()=>collisionRates({collision:'mrt',rates:{bulk:NaN}},.8));
});
