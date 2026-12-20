// 벽의 체적 기여와 실제 정지·유출·접촉 관측을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {vessel,world} from '../src/simulation/liquid/vessels.js';
import * as geometry from '../src/simulation/liquid/geometry/distance.js';
import * as wall from '../src/simulation/liquid/boundaries.js';
import * as validation from '../src/simulation/liquid/validation.js';
import {particles,add} from '../src/simulation/liquid/particles.js';

test('d/4와 d/8 적분은 평면 1/2와 두 직교벽 합집합 3/4을 한 번만 센다',()=>{
  for(const resolution of [4,8]){
    const f=geometry.volumeField(.004,(_,y)=>y,false,resolution);
    const corner=geometry.volumeField(.004,(x,y)=>Math.min(x,y),false,resolution);
    assert.equal(f.step,.004/resolution);
    const p=geometry.sampleWall([0,0,0],f);
    assert.ok(Math.abs(p.B-.5)<1e-12);
    assert.ok(p.gradB[1]<-100);
    assert.ok(Math.abs(geometry.sampleWall([0,0,0],corner).B-.75)<1e-12);
    const c=vessel('glass',0,.1,0,Math.PI/2);
    const s=particles(2,.004);
    Object.assign(s,{cups:[c],volumeMap:true,mapResolution:resolution});
    add(s,...world(c,0,.002,0));wall.project(s);
    assert.ok(s.volumeField.x[0]<-.1&&Math.abs(s.volumeField.y[0])<1e-6);
    assert.equal(geometry.sampleWall([0,c.H,0],s.volumeField.maps[0]).region,'opening');
    assert.equal(geometry.sampleWall([.041,.025,0],s.volumeField.maps[0]).region,'solid');
  }
});

test('수위와 중간 압축, 연속 정착 및 벽 편향 개선을 동시에 판정한다',()=>{
  const c=vessel('glass'),height=.00015/(Math.PI*c.R**2);
  const rows=Array.from({length:12},(_,i)=>({step:i+1,time:9.45+i*.05,d:.005,center:height,
    speed:0,compression:.01,converged:true,balance:0,leaks:0,bias:[-.03,0,0],kinetic:0}));
  const read=()=>validation.restReport(rows,c,150,-.04);
  assert.equal(read().passed,true);
  assert.equal(validation.restReport(rows,c,150).passed,null);
  rows[1].compression=.0201;
  assert.equal(read().passed,false);
  rows[1].compression=.01;rows.at(-2).speed=.011;
  assert.equal(read().settled,false);
  assert.equal(read().passed,false);
});

import * as drop from '../src/simulation/liquid/droplet.js';
import * as contact from '../src/simulation/liquid/wetting.js';

test('반경 5·10·20 mm의 내부 압력은 마지막 승인 스텝의 Pa 환산 자료만 비교한다',()=>{
  for(const radius of [.005,.01,.02]){
    const s=drop.freeSphere(radius,radius/6,.072);
    assert.equal(drop.dropPressure(s,s.material).passed,null);
    s.pressure={unit:'Pa',dt:.001,step:s.step,values:new Float64Array(s.n).fill(.144/radius)};
    s.df={volume:{ok:true},divergence:{ok:true}};
    const p=drop.dropPressure(s,s.material);
    assert.ok(p.validCount>0&&p.validCount<s.n&&Math.abs(p.radiusM/radius-1)<.02);
    assert.equal(p.passed,true);
    s.sigma=0;assert.equal(drop.dropPressure(s,s.material).passed,false);
    s.pressure.values.fill(0);assert.equal(drop.dropPressure(s,s.material).passed,true);
    s.df.divergence.ok=false;assert.equal(drop.dropPressure(s,s.material).passed,null);
  }
});

test('접촉선 이동 방향과 정착 판정은 순간각도와 구별한다',()=>{
  const rows=Array.from({length:7},(_,i)=>({time:(i+1)*.05,angle:90,contacts:8,sectors:8,rms:0,speed:0,converged:true,
    contactRadius:.01+i*.0001}));
  const read=()=>contact.classifyContact(rows,.00125,90);
  assert.ok(Math.abs(read().lineSpeed-.002)<1e-10);
  assert.equal(read().passed,true);
  for(const change of [{angle:94},{sectors:7},{converged:false},{rms:.001}]){
    Object.assign(rows[4],change);
    assert.equal(read().equilibrium,null);
    Object.assign(rows[4],{angle:90,sectors:8,converged:true,rms:0});
  }
});

test('유한 출구 통과 뒤 0.09초 재진입을 취소하고 실제 자세에서 각도를 보간한다',()=>{
  const poses=[{time:2,a:0},{time:3,a:1}];
  const events=[{key:'A.rim',external:true,id:1,time:2.1,signedMl:1},
    {key:'A.rim',external:true,id:1,time:2.19,signedMl:-1},
    {key:'A.rim',external:true,id:2,time:2.5,signedMl:1}];
  assert.equal(validation.firstOverflow(events,poses,2).angle,.5);
  assert.equal(validation.firstOverflow(events,poses,2.51),null);
  assert.equal(validation.firstOverflow(events,[poses[0],{time:2.59,a:.59}],2),null);
  const c=vessel('glass'),nominal=validation.spillAngle(c,150);
  c.rimRadius=.002;
  assert.ok(validation.spillAngle(c,150)>nominal);
});

test('이동 벽의 최초 충돌 시각은 초 단위이며 접선 운동과 열린 입구는 막지 않는다',()=>{
  const c=vessel('glass',0,0);
  const scan=(a,b,start=c,end=c)=>wall.sweepInterval({a,b,r:.002,dt:.01},{start,end});
  const hit=scan([0,.02,0],[.08,.02,0]);
  assert.equal(hit.status,'penetration');
  assert.ok(Math.abs(hit.toi-.00475)<1e-6&&hit.normal[0]<-.99);
  assert.equal(scan([.038,.012,0],[.038,.036,0]).status,'clear');
  assert.equal(scan([0,.02,0],[0,.08,0]).status,'clear');
  assert.equal(scan([0,.02,0],[0,.02,0],vessel('glass',0,0),vessel('tall',0,0)).status,'unresolved');
  assert.equal(scan([0,.02,0],[0,.02,0],{...c,a:-Math.PI/2},{...c,a:Math.PI/2}).status,'penetration');
});

test('원통 내부의 접선 이동은 허용 간격 1 µm 안에서 현 오차로 판정한다',()=>{
  const c=vessel('glass',0,0),r=.002;
  const a=[0,.002-.9e-6,0],b=[.0001,.002-.9e-6,0];
  const hit=wall.sweepInterval({a,b,r,dt:.01},{start:c,end:c,maxSteps:1});
  assert.equal(hit.status,'clear');
});

import * as refined from '../src/simulation/liquid/refinement.js';
test('혼합 간격 압력은 보존되며 회전한 형제·용량 부족·벽 관통은 거절한다',()=>{
  const p={id:1,x:[0,0,0],v:[0,-.1,0],mass:.004**3*1000,d:.004,units:8,zone:1,phase:0};
  const plan={width:.008,capacity:8,split:()=>true};
  const state={rows:[p],time:0};
  assert.equal(refined.advanceRefined(state,100,{...plan,capacity:7}).reason,'capacity');
  assert.equal(refined.advanceRefined(state,100,{...plan,width:.007}).reason,'resolution');
  const c=vessel('glass',0,0);
  assert.equal(refined.advanceRefined(state,100,{...plan,walls:[{start:c,end:c}]}).reason,'wall');
  assert.deepEqual(state,{rows:[p],time:0});
  const r=refined.advanceRefined(state,100,plan);
  assert.ok(r.ok&&r.volumeError===0&&r.momentumError<1e-12);
  assert.equal(state.rows.length,8);
  for(const p of state.rows)p.v[1]+=p.x[0];
  assert.equal(refined.coarsen(state.rows,1).reason,'angular');
  const b={...p,id:2,x:[.005,0,0],pressurePa:10};
  const s={rows:[p,b],time:0};
  const q=refined.advanceRefined(s,100,{...plan,capacity:9,split:p=>p.id===1});
  assert.ok(q.ok&&q.momentumError<1e-12&&s.rows.at(-1).v[0]>0);
});

import * as gas from '../src/simulation/liquid/pockets.js';
test('밀폐 반체적의 절대압과 통기 질량·계면 충격량은 각 한 번씩 반영한다',()=>{
  const c={id:1,volume:50,massG:1,reference:{pressure:101325,volume:100,massG:1},areaVector:[.001,0,0]};
  const advance=(components=[c],ports=[])=>gas.stepPocketPressure(components,ports,.01);
  const row=advance().components[0];
  assert.equal(row.absolutePa,202650);
  assert.ok(Math.abs(row.impulse[0]-1.01325)<1e-10);
  const vent={id:'vent',component:1,rateG:-50};
  const out=advance([c],[vent,vent]);
  assert.equal(out.components[0].absolutePa,101325);
  assert.equal(out.ventMassG,-.5);
  assert.equal(out.components[0].massG,.5);
  assert.equal(c.massG,1);
  assert.equal(advance([{...c,volume:0}]).ok,false);
  assert.equal(advance([{...c,converged:false}]).ok,false);
  assert.equal(advance([c],[{...vent,rateG:-101}]).ok,false);
});
