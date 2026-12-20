// 영역별 시간 간격의 경계 상호작용·동기화와 손실 뒤 재생을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
import {add} from '../src/simulation/liquid/particles.js';
import {measure} from '../src/simulation/liquid/inventory.js';
import {partition,momentumError,replayInterval} from '../src/simulation/liquid/gpu/multirate.js';

function pool(spacing=.0051){
  const s=experiment({d:.005,mode:'realtime',model:'pbf',cups:[vessel('glass')],fill:0,
    capacity:1000,rate:50,height:.17,nozzle:0,multirate:true});
  s.g=0;s.initial=729;
  for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++)for(let k=-4;k<=4;k++)
    add(s,spacing*i,.029+spacing*j,spacing*k);
  measure(s);
  return s;
}

test('같은 질량의 반대 두 입자는 내부 충격으로 총운동량이 달라지지 않는다',()=>{
  const s=pool();s.n=2;
  s.u[0]=.1;s.u[1]=-.1;
  const initial={u:s.u.slice(),v:s.v.slice(),w:s.w.slice(),n:2};
  cpuAdvance(s,.001);
  assert.ok(momentumError(initial,s)<1e-5);
  s.u[0]+=.1;assert.ok(momentumError(initial,s)>.4);
});

test('안정 대기·경계 합류·두 짧은 간격과 긴 간격, 승인 재생 및 기록 누락',()=>{
  const s=pool(),r=pool();
  const one=b=>{cpuAdvance(b,.001);measure(b);};
  one(s);one(r);
  assert.equal(s.interval.kind,'global');
  s.u[0]=r.u[0]=.05;
  one(s);
  const log=s.interval;
  assert.equal(log.kind,'split',log.reason);
  assert.equal(log.h*2,log.H);
  assert.equal(log.iterations.length,3);
  assert.ok(log.crossings.length>0);
  assert.throws(()=>replayInterval(r,{...log,crossings:log.crossings.slice(1)}));
  assert.equal(r.time,.001);
  replayInterval(r,log);
  assert.equal(s.time,r.time);assert.deepEqual(s.x,r.x);assert.deepEqual(s.u,r.u);
  assert.equal(s.step,r.step);
  s.solid[364]=.2;
  assert.equal(partition(s,{h:500}).region[364],0);
});

test('기울임·특수 형상·발생·기록 초과에서는 단일 간격과 같은 수지를 지킨다',()=>{
  const a=pool();a.targets[0].a=.4;
  assert.equal(partition(a,{h:500}).reason,'motion');
  a.cups[0].shape=true;
  assert.equal(partition(a,{h:500}).reason,'shape');
  const s=pool();
  cpuAdvance(s,.001);measure(s);
  s.pour=true;
  cpuAdvance(s,.003);measure(s);
  assert.equal(s.created,1);
  assert.equal(s.interval.kind,'global');
  s.pour=false;s.recordLimit=0;
  cpuAdvance(s,.001);
  assert.equal(s.interval.kind,'global');
  assert.equal(s.created,1);
  assert.equal(s.n,s.initial+1);
});
test('정수 눈금 사이에서 급수 잔여량이 증가하고 안정성 대조가 실패하면 전역 계산으로 돌아간다',()=>{
  const s=pool();cpuAdvance(s,.001);measure(s);
  s.pour=true;
  cpuAdvance(s,.001);
  assert.equal(s.interval.kind,'split');
  assert.equal(s.remainder,.05);assert.equal(s.requestedMl,.05);
  cpuAdvance(s,.002);
  assert.equal(s.created,1);assert.equal(s.interval.kind,'global');
  const dense=pool(.005);
  cpuAdvance(dense,.001);measure(dense);dense.u[0]=.05;
  cpuAdvance(dense,.001);
  assert.equal(dense.interval.kind,'global');
  assert.equal(dense.interval.reason,'운동량 오차');
  assert.equal(dense.time,.002);
});
test('반복 재생과 비워진 기록, 분할 중 새 벽 접촉은 승인하지 않는다',()=>{
  const s=pool();
  cpuAdvance(s,.001);measure(s);
  cpuAdvance(s,.001);measure(s);
  assert.throws(()=>replayInterval(s,s.interval));
  s.recordLimit=0;
  cpuAdvance(s,.001);measure(s);
  assert.equal(s.interval.reason,'경계 기록 초과');
  const r=pool();
  cpuAdvance(r,.001);measure(r);
  r.y[364]=r.cups[0].y+.0026;
  cpuAdvance(r,.001);
  assert.equal(r.interval.kind,'global');
});

import {refine,coarsen,advanceMixed,fromState} from '../src/simulation/liquid/refinement.js';
test('목의 분할은 용량 부족 시 원상 유지하고 전 자식이 같은 구역에 돌아온 뒤에만 병합한다',()=>{
 const s=pool();s.n=2;s.u[0]=1;
 const p=fromState(s);
 assert.equal(refine(p,0,8).ok,false);assert.equal(p.length,2);
 const split=refine(p,0,9);
 assert.ok(split.ok&&split.momentumError<1e-10&&split.volumeError===0);
 assert.equal(p.length,9);
 p[0].zone='neck';assert.equal(coarsen(p,1).ok,false);
 p[0].zone=p[1].zone;
 const before=p.reduce((a,b)=>a+b.mass*b.v[0],0);
 p[0].v[0]+=10;p[1].v[0]-=10;
 assert.ok(advanceMixed(p,.01)<=.25*.0025/11);
 assert.ok(Math.abs(p.reduce((a,b)=>a+b.mass*b.v[0],0)-before)<1e-10);
 assert.ok(coarsen(p,1).ok);assert.equal(p.length,2);
});

import * as refinement from '../src/simulation/liquid/refinement.js';
test('국소·균일 세밀 해를 같은 유입량으로 교차 실행하고 한도가 부족하면 비교를 보류한다',()=>{
 const s=pool();s.n=4;
 for(let i=0;i<s.n;i++){
   s.x[i]=s.z[i]=0;s.y[i]=.015+i*.005;s.v[i]=-.1;
 }
 const rows=fromState(s);
 const a=refinement.compareThroat(rows,{width:.015,capacity:32,until:.6});
 assert.equal(a.samples.length,5);
 assert.ok(a.samples.every(r=>r.fluxError===0&&r.retainedError===0));
 assert.equal(a.samples[0].passedUnits,32);
 assert.equal(refinement.compareThroat(rows,{width:.015,capacity:31,until:.6}).reason,'capacity');
 assert.equal(rows.length,4);
});
