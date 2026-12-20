// 정확도 검증과 해설의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {theory,valid} from '../src/simulation/liquid/validation.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
test('첫 유출 기준은 원통의 폭과 잔량에 의존한다',()=>{
 assert.ok(Math.abs(theory(vessel('glass'),150)-26.4439)<.001);
 assert.ok(Math.abs(theory(vessel('tall'),150)-49.6944)<.001);
 assert.equal(theory(vessel('glass'),0),null);
 assert.equal(valid(4,3),false);
});

import {spillAngle,retainAt,keepCrossing} from '../src/simulation/liquid/validation.js';
test('입술에서 자른 체적은 바닥이 드러난 저충전 원통에서도 감소한다',()=>{
  for(const type of ['glass','tall']){
    const c=vessel(type);
    assert.ok(Math.abs(spillAngle(c,150)-theory(c,150))<.001);
    const a=spillAngle(c,35);
    assert.ok(a>spillAngle(c,125)&&a<90);
    assert.ok(Math.abs(retainAt(c,a)-35)<1e-5);
    assert.equal(spillAngle(c,0),null);
  }
});
test('실제 입자 ID별 외향 교차만 보간하고 잠깐의 재진입은 취소한다',()=>{
  const pending=new Map(),visit=(id,t,a,b)=>keepCrossing(pending,id,t-.01,t,t-.01,t,a,b);
  assert.equal(visit(5,.1,1,-1),null);
  assert.equal(visit(1,.1,-1,1),null);
  assert.equal(visit(2,.11,-1,1),null);
  assert.equal(visit(1,.15,1,-1),null);
  assert.equal(visit(1,.20,-1,1),null);
  assert.equal(visit(1,.21,1,1),null);
  const first=visit(2,.21,1,1);
  assert.equal(first.id,2);
  assert.ok(Math.abs(first.time-.105)<1e-10&&Math.abs(first.angle-.105)<1e-10);
});

import {tiltTrial} from '../src/simulation/liquid/motion.js';
import * as validation from '../src/simulation/liquid/validation.js';
test('입술 접촉만으로 유출되지 않고 회전 시작점을 가로지를 때 회전 시간만 센다',()=>{
 const p=new Map();
 keepCrossing(p,1,0,.01,0,0,-1,0);
 assert.equal(keepCrossing(p,1,.01,.2,0,0,0,0),null);
 const s={cups:[vessel('glass')],targets:[{}],time:.999};
 tiltTrial(s,1,.002);
 assert.ok(Math.abs(s.cups[0].omega-Math.PI/360)<1e-10);
});
test('정착 판정은 미수렴 이후 연속 250 ms를 요구한다',()=>{
 const samples=[];
 for(let i=0;i<=8;i++){
   const stable=validation.settled(samples,{time:i*.05,height:.03,speed:.009,converged:i!==2},.005);
   assert.equal(stable,i===8);
 }
});
