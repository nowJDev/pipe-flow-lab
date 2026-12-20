// 3차원 유한체적법의 보존, 압력 결합, 수송과 수렴 판정을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {researchConditions} from '../src/simulation/flow/conditions.js';

const air={densityKgM3:1,nuM2S:.01,speedMs:.1,lengthM:1,areaM2:1,pressurePa:2,
  turbulenceIntensity:.03,turbulenceLengthM:.1,yawDeg:0,groundMs:0,wheelRadS:0,
  transition:'fully-turbulent',wall:'resolved'};
const flow='../src/simulation/flow/';
const grid=async(geometryId='channel',counts=[3,4,2])=>
  (await import(flow+'fvm-mesh.js')).boxMesh({geometryId,counts,size:[1,1,1]});

test('SI 물성, Re와 압력 기준 및 미지원 조건을 구별한다',async()=>{
  assert.equal(researchConditions(air).reD,10);
  for(const edit of [{reD:8},{muPaS:.02},{compressible:true},{mach:.6},{nuM2S:0}])
    assert.throws(()=>researchConditions({...air,...edit}));
  const {solveFvm}=await import(flow+'fvm.js'),mesh=await grid();
  assert.throws(()=>solveFvm(mesh,{...air,pressurePa:undefined}),/압력/);
  for(const edit of [{dragAxis:[0,1,0]},{liftAxis:[1,0,0]},{inflow:[1,0,0]},{k:-1},{alphaDeg:'0'}])
    assert.throws(()=>solveFvm(mesh,{...air,...edit},{iterations:1}));
});

test('외부 직교 격자에서 단위·형상·방향·면 폐합·메모리·하중 경계를 확인한다',async()=>{
  const mesh=await grid();
  const {readMesh}=await import(flow+'fvm-mesh.js');
  const load=(raw,opts)=>readMesh(raw,{geometryId:'channel',...opts});
  const imported=load(JSON.parse(JSON.stringify(mesh)));
  assert.equal(imported.cells.length,24);
  assert.equal(imported.cells[0].wallDistance,.125);
  for(const change of [m=>m.unit='cm',m=>m.geometryId='plate',m=>m.faces.pop(),
    m=>m.faces.push(m.faces[0]),m=>m.faces[0].vertices.reverse(),m=>m.faces[0].owner=-1,
    m=>m.cells[0].V*=2,m=>m.patches.floor.type='slip',m=>m.cells[0].center[1]=NaN]){
    const raw=structuredClone(mesh); change(raw);
    assert.throws(()=>load(raw));
  }
  assert.throws(()=>load(mesh,{maxBytes:10}));
  assert.throws(()=>readMesh(mesh,{geometryId:'Ahmed-25-4posts'}));
});

test('균일 속도와 일정 압력 보존, 내부 면 양쪽의 질량 변화 부호가 반대다',async()=>{
  const {solveFvm,fluxBalance}=await import(flow+'fvm.js');
  const r=solveFvm(await grid('uniform',[4,4,2]),air,{turbulent:false,iterations:20});
  for(const c of r.cells){
    assert.ok(Math.abs(c.u[0]-.1)<1e-13&&Math.abs(c.p-2)<1e-13);
  }
  const face=r.faces.find(f=>f.neighbour!=null&&f.massFlux>0);
  const b=fluxBalance(r.cells.length,[face]);
  assert.equal(b[face.owner],.0125);
  assert.equal(b[face.neighbour],-.0125);
  assert.equal(r.numericalStatus,'incomparable');
});

test('세 축 사인 제조해의 3차원 Poisson 오차가 격자 세분화로 2차 감소한다',async()=>{
  const {manufacturedError}=await import(flow+'fvm.js');
  const error=n=>manufacturedError(n);
  assert.ok(error(4)/error(8)>3.9&&error(8)/error(16)>3.9);
  assert.ok(error(16)<.002);
});

test('SST의 음의 k는 위치·반복과 함께 거부하고 미수렴 하중은 잠정값이다',async()=>{
  const {solveFvm}=await import(flow+'fvm.js');
  const mesh=await grid('plate');
  assert.throws(()=>solveFvm(mesh,air,{initial:[{k:-1}]}),/k.*0.*0/);
  const r=solveFvm(mesh,air,{iterations:5});
  assert.equal(r.numericalStatus,'fail');
  assert.ok(r.loads.provisional&&r.history.length===5);
  assert.ok(r.cells.every(c=>c.omega>0&&c.k>0&&c.nut>=0));
  assert.ok(r.cells[0].omega>r.cells[9].omega);
  assert.ok(r.history[0].residuals.k>0&&r.history[0].residuals.omega>0);
});

test('압력 구동 평행 채널의 평균 속도, 벽 전단 및 수지와 수렴을 확인한다',async()=>{
  const {solveFvm}=await import(flow+'fvm.js');
  const run=async n=>solveFvm(await grid('channel',[3,n,2]),{...air,inletPressurePa:2.012},
    {iterations:600,turbulent:false});
  const a=await run(4),b=await run(8);
  for(const row of [a,b]){
    assert.ok(row.history.length>=10);
    assert.ok(row.history.at(-1).imbalance<=.0005);
    assert.ok(Math.abs(row.wallShearPa[0]-.006)<1e-6);
    assert.equal(row.numericalStatus,'pass');
    assert.equal(row.loads.provisional,false);
  }
  assert.ok(Math.abs(a.bulkMs-.1)/Math.abs(b.bulkMs-.1)>3.9);
});

test('조밀한 평판에서 SST 수송과 벽 해상도를 모두 검사한다',async()=>{
  const {solveFvm}=await import(flow+'fvm.js');
  const r=solveFvm(await grid('plate',[4,8,2]),air);
  assert.equal(r.numericalStatus,'pass');
  assert.ok(r.yPlus.every(y=>y>0&&y<=1));
  for(const row of r.history.slice(-10))assert.ok(row.stable);
  assert.ok(r.cells.some(c=>Math.abs(c.u[1])>1e-5));
  const coarse=solveFvm(await grid('plate',[4,4,2]),air,{iterations:90});
  assert.equal(coarse.numericalStatus,'fail');
  assert.ok(Math.max(...coarse.yPlus)>1);
  const awaitedMesh=await grid(),aborted=AbortSignal.abort();
  assert.throws(()=>solveFvm(awaitedMesh,air,{signal:aborted}),{name:'AbortError'});
});

test('GPU 미지원·작은 한도는 고정 비교에서 CPU로 대체하지 않는다',async()=>{
  const {solveFvmGpu}=await import(flow+'fvm-gpu.js');
  const mesh=await grid();
  assert.equal((await solveFvmGpu(null,mesh,air)).numericalStatus,'incomparable');
  assert.equal((await solveFvmGpu({limits:{maxBufferSize:4}},mesh,air)).numericalStatus,'incomparable');
  const limits={maxBufferSize:mesh.faces.length*12,maxStorageBufferBindingSize:1e8,maxComputeWorkgroupsPerDimension:1024};
  assert.equal((await solveFvmGpu({limits},mesh,air)).numericalStatus,'incomparable');
});

test('직교 상자 이름만 표준 형상으로 바꾼 외부 체적 격자를 거절한다',async()=>{
  const {readMesh}=await import(flow+'fvm-mesh.js');
  const raw=await grid();
  for(const geometryId of ['Ahmed-25-4posts','TMR-0012-sharp'])
    assert.throws(()=>readMesh({...raw,geometryId},{geometryId}),/기준 형상/);
});

test('측벽과 바닥에서 발달하는 유동의 세 축 속도와 내부 면 수지를 확인한다',async()=>{
  const {readMesh}=await import(flow+'fvm-mesh.js');
  const {solveFvm,fluxBalance}=await import(flow+'fvm.js');
  const m=await grid('plate',[4,6,6]);
  m.patches.side={type:'wall',load:true};
  const r=solveFvm(readMesh(m,{geometryId:'plate'}),air);
  assert.equal(r.numericalStatus,'pass');
  for(const d of [0,1,2])assert.ok(r.cells.some(a=>Math.abs(a.u[d])>.001));
  assert.ok(fluxBalance(r.cells.length,r.faces).every(x=>Math.abs(x)<1e-8));
});

test('유입이 없는 정지 폐영역은 상대 수지와 하중 판정에서 제외한다',async()=>{
  const {solveFvm}=await import(flow+'fvm.js');
  const r=solveFvm(await grid('closed',[2,2,2]),air,{turbulent:false,iterations:10});
  assert.equal(r.imbalance,null);
  assert.equal(r.numericalStatus,'incomparable');
  assert.equal(r.inlet,0);
  assert.ok(r.faces.every(f=>f.massFlux===0));
  assert.ok(r.cells.every(c=>c.p===air.pressurePa&&c.u.every(x=>x===0)));
  assert.ok(r.history.every(h=>h.residuals.continuity===0&&h.residuals.momentum===0));
});
