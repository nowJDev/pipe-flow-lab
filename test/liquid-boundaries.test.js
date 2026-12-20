// 용기 충돌과 물 붓기의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import { particles, add, timeStep } from '../src/simulation/liquid/particles.js';
import { vessel } from '../src/simulation/liquid/vessels.js';
import { project, contains, sweep, wallVelocity } from '../src/simulation/liquid/boundaries.js';
import { emit, fill } from '../src/simulation/liquid/emitter.js';
import { stepPBF } from '../src/simulation/liquid/pbf.js';
test('유리컵의 입구는 열리고 얇은 벽은 막힌다',()=>{
 const c=vessel('glass');
 const s=particles(4,.005);s.cups=[c];
 add(s,0,.1,0);add(s,.039,.03,0);
 project(s);
 assert.ok(s.y[0]>.09 && s.x[1]<.038);
 assert.ok(sweep(c,[0,.03,0],[.08,.03,0],.0025));
 assert.equal(sweep(c,[0,.03,0],[0,.12,0],.0025),false);
 assert.deepEqual(wallVelocity({...c,omega:2},0,c.y+.1).map(x=>+x.toFixed(3)),[.2,0,0]);
});
test('노즐 잔여량, 공급 차단과 수조 유지',()=>{
 const s=particles(1500,.005);
 s.cups=[vessel('glass')]; s.height=.18;s.nozzle=0;s.pour=true;s.rate=50;
 emit(s,.001);assert.equal(s.n,0);emit(s,.002);assert.equal(s.n,1);
 const t=particles(1500,.005);t.cups=s.cups;
 fill(t,100);assert.equal(t.n,800);
 for(let j=0;j<20;j++)stepPBF(t,timeStep(t),project);
 for(let i=0;i<t.n;i++)assert.ok(contains(t.cups[0],t.x[i],t.y[i],t.z[i]));
});
import {experiment,prepare} from '../src/simulation/liquid/engine.js';
test('작은 입자도 첫 급수에서 노즐을 스스로 막지 않는다',()=>{
 for(const d of [.002,.0015,.00125]){
  const s=experiment({d,capacity:2000,cups:[vessel('glass')],fill:0,height:.17,nozzle:0,rate:100});
  s.pour=true;prepare(s);
  assert.ok(s.pour&&s.n>0);
 }
});
test('예측점이 반대편에서 끝나도 얇은 벽 앞에서 멈춘다',()=>{
 const s=particles(1,.005);s.cups=[vessel('glass')];s.g=0;
 add(s,0,.03,0,20);stepPBF(s,.004,project);
 assert.ok(s.x[0]>.035&&s.x[0]<.038);
});

import {pairs,density,kernel} from '../src/simulation/liquid/neighbors.js';
test('체적 지도는 평면과 원통의 잘린 커널을 한 번만 더하고 입술 너머는 비운다',()=>{
 const c=vessel('glass',0,.1),s=particles(10,.005);
 s.cups=[c];s.volumeMap=true;
 add(s,0,.0025,0);add(s,.0375,.125,0);add(s,.0445,.125,0);
 add(s,0,c.y+c.H,0);add(s,.0375,c.y+c.H,0);
 project(s);const list=pairs(s);density(s,list);
 assert.equal(list.count,0);
 assert.ok(s.rho[0]-kernel>.21&&s.rho[0]-kernel<.24);
 assert.ok(s.rho[1]>s.rho[4]&&s.rho[4]>s.rho[3]);
 assert.ok(Math.abs(s.rho[3]-kernel)<1e-6);
 assert.ok(s.gx[1]>0&&s.gx[2]<0&&s.gy[0]<0);
});

test('원통 입술 반경과 최소 접촉 거리를 따로 바꿀 수 있다',()=>{
 const c=vessel('glass',0,.1);
 assert.equal(sweep(c,[.039,.1+c.H+.0005,0],[.039,.1+c.H+.0005,0]),false);
 c.rimRadius=.0025;
 assert.equal(sweep(c,[.039,.1+c.H+.0005,0],[.039,.1+c.H+.0005,0]),true);
 const s=particles(1,.005);s.cups=[c];s.clearance=.002;
 add(s,.039,.13,0);project(s);assert.ok(Math.abs(s.x[0]-.038)<1e-7);
});
