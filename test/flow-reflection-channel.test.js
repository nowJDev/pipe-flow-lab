// DFG 이차 벽 반사와 고종횡비 채널의 물리 잔차를 독립적으로 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildD2Case,d2Lattice,d2Opposite} from '../src/simulation/flow/d2q9.js';
import {dfgExperiments,dfgRequest} from '../src/simulation/flow/validation.js';
import {channel,initialFields} from '../src/simulation/flow/channel.js';
import {solveFvm} from '../src/simulation/flow/fvm.js';
import {boxMesh} from '../src/simulation/flow/fvm-mesh.js';

test('원통에서 반 셀보다 먼 벽의 이차 반사는 이차 분포를 복원한다',async()=>{
  const {grid,config}=buildD2Case(10,{wallRule:'bfl2',storage:'f64',population:'shifted',forceMode:'centered'});
  const {size,boundary:b}=grid;
  const {k,j,slot}=b.links.find(({slot,j})=>j===1&&b.q[slot]>.6);
  const i=d2Opposite[j],f=x=>1e-4*(2+x+x*x);
  config.ramp=0;
  config.conditions.uLat=0;
  config.maxSteps=1;
  const sim=await d2Lattice(null,grid,config);
  const a=f(1-2*b.q[slot]);
  sim.populations[j*size+k]=a;
  sim.populations[i*size+k]=f(1);
  sim.populations[i*size+k-1]=f(2);
  sim.step();
  sim.takeLoads();
  const impulse=b.exchange.links.find(l=>l.slot===slot).impulse;
  assert.ok(Math.abs(impulse-a-f(0))<1e-15);
  const {solver}=dfgExperiments({extended:true}).find(e=>e.axis==='bfl2');
  assert.equal(dfgRequest({schemaVersion:'4.0',solver},'webgpu').solver.wallRule,'bfl2');
  assert.throws(()=>dfgRequest({schemaVersion:'4.0',solver:{...solver,lattice:'d3q19'}},'webgpu'));
});

test('Reτ 180 개방 채널에서 보정 전 잔차 4개와 마지막 10회 안정성을 유지한다',()=>{
  const ref=channel({cells:96,reTau:180});
  const mesh=boxMesh({geometryId:'channel',counts:[2,192,2],size:[.01,.02,.01]});
  const input={densityKgM3:1.2,nuM2S:ref.nu,speedMs:ref.bulkMs,lengthM:.02,areaM2:.0001,pressurePa:0,
    turbulenceIntensity:.03,turbulenceLengthM:.001,yawDeg:0,groundMs:0,wheelRadS:0,
    transition:'fully-turbulent',wall:'resolved',inletPressurePa:ref.gradientPaM*.01};
  const r=solveFvm(mesh,input,{initial:initialFields(mesh,ref),pressure:'multigrid',mg:{smoother:'line'},coupledLines:true,iterations:640});
  assert.ok(r.history[127].relative.momentum<.002);
  assert.equal(r.numericalStatus,'pass');
  assert.equal(r.boundary,'open');
  assert.ok(r.history.slice(-10).every(h=>h.stable&&Object.values(h.relative).every(x=>x<=1e-5)));
  assert.ok(r.yPlus.every(x=>x>0&&x<=1));
  assert.throws(()=>solveFvm(mesh,input,{coupledLines:true}),/다중격자/);
  assert.throws(()=>solveFvm(mesh,input,{pressure:'multigrid',coupledLines:true,secondOrder:true}),/선 결합/);
});
