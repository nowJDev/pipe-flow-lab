// DFSPH 정밀도 비교의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {particles,add} from '../src/simulation/liquid/particles.js';
import {pairs,density} from '../src/simulation/liquid/neighbors.js';
import {correct,stepDF,viscosity} from '../src/simulation/liquid/dfsph.js';
test('접근 입자의 운동량을 유지하며 발산과 운동 에너지를 줄인다',()=>{
 const s=particles(20,.005);add(s,0,.03,0,1);add(s,.003,.03,0,-1);
 const p=pairs(s);density(s,p);viscosity(s,p,.001,.001);
 assert.ok(s.u[0]<1);
 const info=correct(s,p,.001,false);
 assert.ok(s.u[0]<.1 && Math.abs(s.u[0]+s.u[1])<1e-5);
 assert.equal(info.mean,null);
});
test('반복 한도와 해석 시간 기록',()=>{
 const s=particles(10,.005);s.limit=1;
 add(s,0,.04,0,.1);add(s,.003,.04,0,-.1);
 stepDF(s,.001,()=>{});
 assert.ok(s.df.volume.count<=1&&s.time>0);
});
