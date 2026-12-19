// 용기와 조작의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import { vessel, local, world, capacity, names, nextTab } from '../src/simulation/liquid/vessels.js';
test('두 규격 원통은 250 mL이고 모든 내부 용량은 양수다',()=>{
 for(const type of ['glass','tall'])assert.ok(Math.abs(capacity(vessel(type))-250)<.01);
 for(const type of Object.keys(names))assert.ok(capacity(vessel(type))>100);
 assert.throws(()=>vessel('invalid'));
});
test('좌표 변환과 세 탭의 왕복 순환',()=>{
 const c=vessel('mug',.1,.05,.04,1.2);
 const p=local(c,...world(c,.01,.02,.03));
 assert.ok(p.every((x,i)=>Math.abs(x-.01*(i+1))<1e-7));
 assert.equal(nextTab(2,'ArrowRight',3),0);
 assert.equal(nextTab(0,'ArrowLeft',3),2);
 assert.equal(nextTab(0,'End',3),2);
});
