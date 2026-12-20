// 다상 유동과 기포의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {star} from '../src/simulation/liquid/riemann.js';
import {tank,stepTwo,summary} from '../src/simulation/liquid/phases.js';
import {particles} from '../src/simulation/liquid/particles.js';
test('리만 공통 속도와 압력, 양상별 질량 보존',()=>{
 assert.deepEqual(star(2,2,5,5,10,100),[2,5]);
 for(const model of ['oil','inverse','bubble','neck']){
  const s=particles(10000,.005);s.model=model;s.cups=[];s.ratio=10;
  tank(s);const base=summary(s);
  for(let k=0;k<25;k++)stepTwo(s,.000045);
  const after=summary(s);
  assert.deepEqual(after.mass,base.mass);assert.ok(after.mass.every(v=>v>0));
  assert.ok(after.centers.every(Number.isFinite));
  if(model==='bubble')assert.ok(after.centers[1]>base.centers[1]);
 }
});
import {stress} from '../src/simulation/liquid/interfacial.js';
import {pairs} from '../src/simulation/liquid/neighbors.js';
test('계면 응력은 상별 질량이 달라도 합력을 만들지 않는다',()=>{
 const s=particles(2000,.005);s.model='bubble';s.ratio=10;s.tension=.03;tank(s);
 stress(s,pairs(s));
 assert.ok(s.dx.some(v=>Math.abs(v)>.01));
 for(const a of [s.dx,s.dy,s.dz]){
  const F=a.reduce((sum,v,i)=>sum+v*s.ref[s.phase[i]],0);
  assert.ok(Math.abs(F)<.02);
 }
});
test('병목 해상도를 바꿔도 외부 수조와 병의 물리 치수가 유지된다',()=>{
 const s=particles(80000,.0025);s.model='neck';s.wide=true;tank(s);
 assert.equal(s.box.H,.18);
 assert.equal(s.cups[0].profile.at(-1)[1],.02);
 assert.ok(s.n>50000);
});

import * as gas from '../src/simulation/liquid/pockets.js';
test('사이펀 액주 중단과 50 ms 배출 공백은 지속 시간에서 제외한다',()=>{
 const log={};
 for(let i=0;i<=5;i++)gas.siphonStatus(log,true,i*.05,i*.05);
 assert.equal(log.siphonFlow,undefined);
 for(let i=0;i<=7;i++)gas.siphonStatus(log,true,.3+i*.04,.3+i*.04);
 assert.ok(log.siphonFlow>=.55);
 log.lastEntry=.6;
 gas.siphonStatus(log,false,.61,.58);assert.equal(log.siphonBreak,undefined);
 gas.siphonStatus(log,false,.67,.58);assert.equal(log.siphonBreak,.67);
});
