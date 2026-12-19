// CPU 입자 해석의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import { particles, add } from '../src/simulation/liquid/particles.js';
import { pairs } from '../src/simulation/liquid/neighbors.js';
import { stepPBF } from '../src/simulation/liquid/pbf.js';
test('음수 좌표와 셀 경계를 사이에 둔 모든 쌍을 한 번만 센다',()=>{
 const s=particles(40,.005);
 for(const x of [-.0001,.0001,.01001])add(s,x,.1,0);
 const list=pairs(s);
 assert.equal(list.count,2);
});
test('단독 입자 낙하와 정지 시 속도 보존',()=>{
 const s=particles(2,.005);
 add(s,0,.1,0);
 stepPBF(s,.002);
 assert.ok(Math.abs(s.y[0]-(.1-9.81*.002**2))<1e-7);
 assert.ok(Math.abs(s.v[0]+.01962)<1e-5);
});
test('압축된 입자군의 밀도 보정은 바깥을 향한다',()=>{
 const s=particles(40,.005);
 for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)add(s,.003*i,.1+.003*j,.003*k);
 stepPBF(s,.002);
 assert.ok(s.x[0]<-.003 && s.x[26]>.003);
});
