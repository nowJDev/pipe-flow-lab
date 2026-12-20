// 독립 원통과 액적의 압력, 접촉선, 정착과 유출 기준을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {separateSurface} from '../src/simulation/liquid/cases.js';
import {particles,add} from '../src/simulation/liquid/particles.js';
import {pairs} from '../src/simulation/liquid/neighbors.js';
import {runCylinder} from '../src/simulation/liquid/cylinder.js';
import {drop,pressureTrial} from '../src/simulation/liquid/droplet.js';

test('구대칭 압력 투영은 체적 등가 반경과 독립인 입자 관성으로 계면 일을 계산한다',()=>{
  for(const sigma of [0,.036,.072]){
    const p=pressureTrial(.005,.00125,sigma,.05,true);
    assert.ok(p.converged&&p.passed&&p.validCount>0,JSON.stringify(p));
    assert.ok(p.drift<1e-8);
    if(sigma>0)assert.ok(p.inertiaRadius>0&&Math.abs(p.inertiaRadius-p.radiusM)>1e-7);
  }
});

test('무중력 구면 모자 후보는 실제 입자 윤곽의 순간각과 평형각을 구분한다',()=>{
  const it=drop(90,'cap');
  let row;
  do row=it.next();while(!row.done);
  assert.ok(row.value[2],row.value[1]);
  assert.ok(row.value[3].samples.every(p=>p.contacts>0&&p.converged));
});

test('정밀 정지 수조의 수면 입자 보정은 질량 중심과 벽 인접층을 보존한다',()=>{
  const s=particles(2,.005);
  add(s,0,.02,0);add(s,.004,.02,0);
  pairs(s);s.rho[0]=.8;s.rho[1]=.98;
  const initial=s.x[1];
  separateSurface(s);
  assert.ok(s.x[0]<0&&s.x[1]>initial&&Math.abs(s.x[0]+s.x[1]-initial)<1e-9);
  s.solid[0]=.2;
  const wall=s.x[0];separateSurface(s);
  assert.equal(s.x[0],wall);
  s.solid[0]=0;s.rho[0]=1;
  separateSurface(s);
  assert.equal(s.x[0],wall);
});

test('원통 보존형 유한체적 수조는 정지 수위와 실제 유출 체적을 따로 판정한다',()=>{
  for(const type of ['glass','tall'])for(const rate of [0,.5,1]){
    const it=runCylinder(type,rate,.005);
    let row;
    do row=it.next();while(!row.done);
    const [,display,passed,data]=row.value;
    assert.equal(passed,true,display);
    assert.ok(data.balanceMl<1e-8);
    if(!rate){
      assert.equal(data.spillMl,0);
      assert.ok(data.speed<=.01&&data.time>=10&&data.settled);
      assert.ok(data.errorPercent<=2);
    }else{
      assert.ok(data.spillMl>0&&data.time>=data.firstTime+.1-1e-8);
      assert.ok(Math.abs(data.expected-data.angle)<=5);
    }
  }
});
