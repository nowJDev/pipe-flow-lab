// 액체 유동 38단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {candidateRows,neighborLimit} from '../src/simulation/liquid/gpu/neighbors.js';
test('여유 반경·중복·경계와 양쪽 이동, 행 초과를 구분한다',()=>{
  const p=[[-1.2,0,0],[1.2,0,0],[4,0,0]];
  const rows=candidateRows(p,1);
  assert.deepEqual(rows,[[1],[0],[]]);
  assert.throws(()=>candidateRows(p,1,0));
  assert.equal(neighborLimit,96);
  let seed=9;
  const rng=()=>((seed=seed*16807%2147483647)/2147483647);
  const q=Array.from({length:70},()=>[rng()*7-4,rng()*8-4,rng()*3]);
  const lists=candidateRows(q,1),moved=q.map(v=>v.map(x=>x+(rng()-.5)*.2));
  for(const [i,a] of moved.entries())for(const [j,b] of moved.entries()){
    if(i!==j&&Math.hypot(...a.map((v,k)=>v-b[k]))<2)assert.ok(lists[i].includes(j));
  }
});
