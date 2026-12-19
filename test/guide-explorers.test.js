// 알고리즘 해설의 원리 모형이 해석기의 공간·시간 규칙을 따르는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neighbors, lattice, face, levels, closest } from '../src/guide/explorers.js';
test('둘레는 순환하며 관의 길이 방향 끝은 닫혀 있다', () => {
  assert.deepEqual(neighbors(0,0),[null,[1,0],[0,63],[0,1]]);
  assert.deepEqual(neighbors(127,63),[[126,63],null,[127,62],[127,0]]);
  assert.deepEqual(closest({u:1,v:1}),[127,0]);
});
test('정지, 축과 대각선 방향의 가중치와 반대 방향', () => {
  assert.deepEqual([0,1,2].map(i=>lattice.filter(v=>v.xyz.filter(Boolean).length===i).length),[1,6,12]);
  assert.ok(Math.abs(lattice.reduce((s,v)=>s+v.weight,0)-1)<1e-12);
  for(const v of lattice) assert.ok(v.xyz.every((x,i)=>x===-lattice[v.opposite].xyz[i]));
  for(const axis of [0,1,2]) for(const sign of [-1,1]) assert.equal(face(axis,sign).length,5);
});
test('국소 격자에서 한 단계마다 두 번 진행한다', () => {
  assert.deepEqual(levels(64).map(v=>v.steps),[1,2,4]);
  assert.equal(levels(128).at(-1).steps,8);
});
