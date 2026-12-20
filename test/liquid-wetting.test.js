// 표면장력과 젖음의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {particles,add} from '../src/simulation/liquid/particles.js';
import {pairs,density} from '../src/simulation/liquid/neighbors.js';
import {capillary,laplace} from '../src/simulation/liquid/capillary.js';
import {wetNormal} from '../src/simulation/liquid/wetting.js';
test('기준 압력차, 젖음 각도와 무중력 구의 합력',()=>{
 assert.ok(Math.abs(laplace(.072,.01)-14.4)<1e-8);
 for(const angle of [60,90,120])assert.ok(Math.abs(wetNormal([1,0,0],[0,1,0],angle)[1]-Math.cos(angle*Math.PI/180))<1e-6);
 const s=particles(3000,.00125);s.sigma=.072;s.theta=90;
 for(let i=-8;i<=8;i++)for(let j=-8;j<=8;j++)for(let k=-8;k<=8;k++)if(i*i+j*j+k*k<=64)add(s,i*s.d,j*s.d,k*s.d);
 const p=pairs(s);density(s,p);capillary(s,p,.0001);
 assert.ok(s.cap.max>0&&Math.abs(s.u.reduce((a,b)=>a+b,0))<.00001);
});
import {contactAngle} from '../src/simulation/liquid/wetting.js';
test('벽 위 구면 윤곽의 접촉각을 입력값 없이 복원한다',()=>{
 for(const a of [60,90,120]){
  const h=-Math.cos(a*Math.PI/180);
  const points=Array.from({length:8},(_,i)=>[Math.sqrt(1-(i/10)**2),h+i/10]);
  assert.ok(Math.abs(contactAngle(points)-a)<.001);
 }
});

import {stableContact} from '../src/simulation/liquid/wetting.js';
test('윤곽이 없거나 각도가 계속 바뀌면 정착한 접촉각을 보고하지 않는다',()=>{
  assert.equal(stableContact([89,null,91,90,90]),null);
  assert.equal(stableContact([50,55,60,65,70]),null);
  assert.equal(stableContact([88,88]),null);
  assert.equal(stableContact([90,90,89,91,90]),90);
});

test('후보 선장력의 벽 없는 대칭 응력은 내부 쌍의 합력을 보존한다',()=>{
 const s=particles(200,.00125);
 Object.assign(s,{sigma:.072,theta:60,lineStress:true});
 for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)for(let k=-2;k<=2;k++)
  if(i*i+j*j+k*k<=6)add(s,i*s.d,j*s.d,k*s.d);
 const p=pairs(s);density(s,p);capillary(s,p,.0001);
 assert.ok(s.cap.max>0);
 for(const x of [s.u,s.v,s.w])assert.ok(Math.abs(x.reduce((sum,v)=>sum+v,0))<1e-6);
});
