// 기체 연결과 분열·합체, 교차 방향, 특수 용기 밀도 및 질량을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {add,particles} from '../src/simulation/liquid/particles.js';
import {pairs} from '../src/simulation/liquid/neighbors.js';
import {observe,exchange,openLog,startTracking,trackFlux} from '../src/simulation/liquid/pockets.js';
import {isTank,tank,phaseStep,stepTwo,summary,pocketCases,pocketSpacing} from '../src/simulation/liquid/phases.js';
import {model} from '../src/simulation/liquid/geometry/compile.js';
import {vessel} from '../src/simulation/liquid/vessels.js';

test('벽으로 갈린 기체는 세 번 확인하고 합류할 때 두 이력을 남긴다',()=>{
  const s=particles(24,.005);
  s.ref=[1000,100];s.sound=20;
  s.box={R:.06,H:.12};s.gas=true;
  s.inner=new Uint8Array(s.capacity);
  for(let i=0;i<17;i++){
    const a=add(s,.0575-i*s.d,.06,0,0,0,0,1);
    s.rho[a]=i>=8?1.001:1;s.inner[a]=+(i>=8);
  }
  s.separated=(i,j)=>(i<8)!==(j<8);
  const record=openLog();
  assert.equal(observe(record,s,pairs(s)).count,0);
  assert.equal(observe(record,s,pairs(s)).count,0);
  const apart=observe(record,s,pairs(s));
  assert.equal(apart.count,1);
  assert.ok(Math.abs(apart.volume-9*s.unit/1.001)<1e-5);
  assert.ok(Math.abs(apart.pressure-40)<.005);
  s.separated=null;
  const together=observe(record,s,pairs(s));
  assert.equal(together.count,0);
  assert.equal(together.components[0].parents.length,2);
  s.separated=(i,j)=>(i<8)!==(j<8);
  const split=observe(record,s,pairs(s));
  assert.equal(split.components.length,2);
  for(const c of split.components)assert.deepEqual(c.parents,[together.components[0].id]);
  assert.equal(split.count,0);
});

test('입구별 질량과 방향을 구분하고 내부 왕복은 외부 유량에서 제외한다',()=>{
  const s={unit:.125,ref:[1000,100],flux:[0,0]};
  const log=openLog();
  exchange(log,s,'rim',0,1,.025,true);
  exchange(log,s,'rim',1,-1,.030,true,1.25);
  exchange(log,s,'rim',0,-1,.035,true);
  exchange(log,s,'neck',1,-1,.040,false);
  assert.deepEqual(s.flux,[1,1]);
  assert.equal(log.firstWater,.025);
  assert.equal(log.firstGas,.030);
  assert.equal(log.ports.rim.out[0],.125);
  assert.equal(log.ports.rim.in[1],.0125);
  assert.equal(log.ports.neck.in[1],.0125);
  assert.equal(log.ports.rim.in[0],.125);
  assert.ok(Math.abs(log.incomingGas-.1)<1e-8);
});


test('연결관, 통기구와 덮개는 실제 고체와 유체 구역을 변경한다',()=>{
  assert.ok(model('hourglassWide').wall(7,40,0)>0);
  assert.ok(model('hourglass').wall(7,40,0)<0);
  assert.ok(model('vented').ports.some(p=>p.id==='vent'));
  assert.ok(model('twinClosed').wall(20,71,0)<0);
  assert.equal(model('twinClosed').region(20,71,0),'');
  assert.ok(!model('twinClosed').ports.some(p=>p.id==='rimR'));
});

test('모든 기체 사례가 실제 두 상을 적분하고 방향별 부츠 물의 양을 유지한다',()=>{
  assert.ok(isTank('pockets'));
  assert.equal(Object.keys(pocketCases).length,10);
  const mass={};
  for(const scenario of Object.keys(pocketCases)){
    const s=particles(180000,pocketSpacing(scenario)*.001);
    Object.assign(s,{model:'pockets',scenario,ratio:10});
    tank(s);
    const before=summary(s);
    if(scenario==='dry')assert.equal(before.pockets.column,false);
    if(scenario==='primed')assert.equal(before.pockets.column,true);
    if(scenario==='vented'){
      const cap=s.log.zones.filter((zone,i)=>zone==='tube'&&s.y[i]-s.cups[0].y>.065&&s.phase[i]===1);
      assert.ok(cap.length>0);
    }
    mass[scenario]=before.mass[0];
    assert.ok(before.mass.every(v=>v>0));
    assert.ok(Number.isFinite(before.pockets.external)||scenario.startsWith('hourglass'));
    assert.ok(s.n<s.capacity);
    for(let k=0;k<2;k++)stepTwo(s,phaseStep(s));
    const after=summary(s);
    assert.equal(s.step,2);
    assert.ok(after.error<=.01);
    assert.equal(after.pockets.leaks,0,scenario);
    assert.ok(after.pockets.details);
    assert.deepEqual(after.mass,before.mass);
    assert.ok(after.centers.every(Number.isFinite));
  }
  assert.equal(mass.bootUp,mass.bootDown);
  assert.equal(mass.bootUp,mass.bootSide);
  assert.equal(pocketSpacing('hourglassWide'),pocketSpacing('hourglass'));
  assert.equal(mass.hourglass,mass.hourglassWide);
  assert.ok(Math.abs(mass.hourglass-54)<1e-4);
  assert.ok(mass.primed>mass.dry);
  assert.equal(mass.twin,mass.twinClosed);
});

test('병의 물·기체가 실제 밀도비에서도 음속 하한과 유한 시간 간격을 지킨다',()=>{
  const s=particles(10000,.005);
  Object.assign(s,{model:'neck',scenario:'twinClosed',ratio:1000/1.2,tension:.072});
  tank(s);
  assert.ok(s.sound**2>=.99999*s.g*s.box.H*s.ratio/.1);
  assert.ok(phaseStep(s)>0&&phaseStep(s)<=.2*s.d/s.sound);
  stepTwo(s,phaseStep(s));
  const m=summary(s);
  assert.ok(Number.isFinite(m.pockets.external));
  assert.equal(m.error,0);
  assert.equal(m.pockets.period,null);
  assert.ok(!m.pockets.details.includes('좌우 기압차'));
});

test('병 입구에서 되돌아가는 입자를 제외하고 실제 반대편 도착만 센다',()=>{
  const s=particles(2,.005);
  const c=vessel('bottle',0,0);s.inner=new Uint8Array(2);
  Object.assign(s,{cups:[c],ref:[1000,100],flux:[0,0]});
  add(s,0,c.H-.002,0);
  add(s,0,c.H+.002,0,0,0,0,1);
  startTracking(s);
  for(const delta of [.0005,-.0005,.0005,.002]){
    s.oldY.set(s.y);
    s.y[0]=c.H+delta;s.y[1]=c.H-delta;
    trackFlux(s,.01);s.time+=.01;
    assert.deepEqual(s.flux,delta===.002?[1,1]:[0,0]);
  }
  assert.equal(s.log.leaks,0);
  assert.ok(Math.abs(s.log.firstGas-.025)<1e-6);
});

test('중력이 없는 정지 계면과 짧은 균일 이동에서 압력과 질량이 유지된다',()=>{
  for(const speed of [0,.01]){
    const s=particles(10000,.005);
    Object.assign(s,{model:'oil',g:0});
    tank(s);
    // 경계에 닿는 입자도 같은 속도로 움직일 수 있도록 수조만 넓힌다.
    s.box.R+=.02;
    s.u.fill(speed,0,s.n);
    const before=summary(s);
    for(let i=0;i<5;i++)stepTwo(s,phaseStep(s));
    assert.deepEqual(summary(s).mass,before.mass);
    for(let i=0;i<s.n;i++){
      assert.ok(Math.abs(s.u[i]-speed)<1e-7);
      assert.equal(s.rho[i],1);
    }
  }
});

test('비정상 밀도가 발견되면 앞 입자의 위치나 시간을 일부만 전진시키지 않는다',()=>{
  const s=particles(10000,.005);
  Object.assign(s,{model:'oil',g:0});
  tank(s);
  s.u[0]=.01;
  s.rho[s.n-1]=-1;
  const previous=s.x.slice();
  assert.throws(()=>stepTwo(s,phaseStep(s)),/밀도|압력/);
  assert.equal(s.time,0);
  assert.equal(s.step,0);
  assert.deepEqual(s.x,previous);
});

test('기체가 분열하고 합쳐져도 부모별 이월 질량과 전체 수지가 맞는다',()=>{
  const s=particles(20,.005),log=openLog();
  Object.assign(s,{ref:[1000,100],sound:20,box:{R:.08,H:.16},inner:new Uint8Array(20)});
  for(let i=0;i<16;i++){
    const j=add(s,.0775-i*.005,.05,0,0,0,0,1);
    s.rho[j]=1;s.inner[j]=+(i>=8);
  }
  const start=observe(log,s,pairs(s));
  s.separated=(i,j)=>(i<8)!==(j<8);
  const apart=observe(log,s,pairs(s));
  assert.equal(apart.gasBalance.residual,0);
  assert.equal(apart.gasBalance.splits,1);
  assert.equal(apart.components.reduce((m,c)=>m+c.massG,0),start.gasBalance.massG);
  s.separated=null;
  const merged=observe(log,s,pairs(s));
  assert.equal(merged.gasBalance.merges,1);
  assert.equal(merged.gasBalance.residual,0);
  s.phase[2]=0;
  const missing=observe(log,s,pairs(s));
  assert.equal(missing.gasBalance.residual,1);
});

test('밀폐 기체의 절대압 비교는 질량 변화와 통기 시 기준을 재설정한다',()=>{
 const s=particles(10,.005),log=openLog();
 Object.assign(s,{ref:[1000,100],sound:20,box:{R:.1,H:.2},inner:new Uint8Array(10),gasGamma:1});
 for(let i=0;i<8;i++){add(s,.005*i,.05,0,0,0,0,1);s.rho[i]=1;s.inner[i]=1;}
 const read=()=>observe(log,s,pairs(s)).components[0];
 assert.equal(read().absolutePa,101325);
 s.rho.fill(2);assert.equal(read().predictedPa,202650);
 s.box.R=.04;assert.equal(read().predictedPa,null);
 s.box.R=.1;assert.equal(read().predictedPa,null);
});

import * as pockets from '../src/simulation/liquid/pockets.js';
test('기체의 다른 연결 분할과 수렴 전 GPU 라벨은 압력 결합에서 제외한다',()=>{
 const s=particles(8,.005);
 Object.assign(s,{ref:[1000,100],sound:20,box:{R:.04,H:.2},inner:new Uint8Array(8)});
 for(const x of [0,.005,.03,.035]){const i=add(s,x,.05,0,0,0,0,1);s.rho[i]=1;}
 const list=pairs(s);
 const result=pockets.verifyGasLabels(s,list,[1,1,2,2],true);
 assert.ok(result.agrees);
 assert.deepEqual(result.components.map(c=>c.outer),[false,true]);
 assert.ok(Math.abs(result.components[1].massG-.025)<1e-10);
 assert.equal(pockets.verifyGasLabels(s,list,[1,1,1,1],true).agrees,false);
 assert.equal(pockets.verifyGasLabels(s,list,[1,1,2,2],false).agrees,false);
});

test('같은 입자가 같은 시각에 두 외부 출구로 잡혀도 통기 질량은 한 번만 적분한다',()=>{
 const s=particles(1,.005),c=vessel('bottle',0,0);
 Object.assign(s,{cups:[c],inner:new Uint8Array(1),ref:[1000,100],flux:[0,0]});
 add(s,0,c.H+.003,0,0,0,0,1);s.rho[0]=1;startTracking(s);
 s.log.faces.push({...s.log.faces[0],id:'same'});
 s.oldY.set(s.y);s.y[0]=c.H-.003;
 trackFlux(s,.01);
 assert.equal(s.flux[1],1);
 assert.ok(Math.abs(s.log.ventMassG-.0125)<1e-8);
});
