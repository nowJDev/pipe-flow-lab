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

test('홀수 격자 제한은 적분 합을 보존하고 선형장과 상수장을 연장한다',async()=>{
  const {coarsen,restrict,prolong,solveCorrection}=await import(flow+'fvm-mg.js');
  const mesh=await grid('channel',[2,9,2]);
  for(const f of mesh.faces)f.coeff=f.type==='internal'||f.type==='outlet'?1:0;
  const coarse=coarsen(mesh);
  assert.equal(coarse.cells.length,20);
  assert.equal(restrict(coarse,mesh.cells.map(()=>1)).reduce((s,x)=>s+x),36);
  for(const g of [()=>7,c=>3*c.center[1]-1]){
    const values=prolong(coarse,coarse.cells.map(g));
    assert.ok(values.every((v,i)=>Math.abs(v-g(mesh.cells[i]))<1e-12));
  }
  const rhs=mesh.cells.map((_,i)=>Math.cos(i));
  const solved=solveCorrection({...mesh,rhs});
  assert.ok(solved.residuals.at(-1)<solved.residuals[0]*1e-5);
  for(const f of mesh.faces)if(f.type==='outlet')f.coeff=0;
  assert.match(solveCorrection({...mesh,rhs}).reason,/기준/);
});

test('다중격자 압력 보정 전후의 불균형과 층류 해를 기록한다',async()=>{
  const {solveFvm}=await import(flow+'fvm.js');
  const r=solveFvm(await grid('channel',[3,8,2]),{...air,inletPressurePa:2.012},
    {turbulent:false,pressure:'multigrid'});
  assert.equal(r.numericalStatus,'pass');
  assert.equal(r.history[0].pressure.method,'multigrid');
  assert.ok(r.history[0].correctedContinuity<r.history[0].residuals.continuity*1e-5);
});

test('대칭 초기장은 채널 유량과 벽 구배를 보존하고 주기 구동과 개방 경계를 구별한다',async()=>{
  const {channel,initialFields}=await import(flow+'channel.js');
  const {solveFvm}=await import(flow+'fvm.js');
  const ref=channel({cells:8,halfHeightM:.5,muPaS:.01,densityKgM3:1,reTau:10,turbulent:false});
  const mesh=await grid('channel',[2,16,2]);
  const initial=initialFields(mesh,ref);
  assert.equal(initial[0].u[0],initial[30].u[0]);
  assert.ok(Math.abs(initial.reduce((s,a)=>s+a.u[0],0)/initial.length-ref.bulkMs)<1e-12);
  assert.throws(()=>solveFvm(mesh,air,{periodic:{}}));
  const r=solveFvm(mesh,air,{initial,periodic:{gradientPaM:ref.gradientPaM},turbulent:false,iterations:20});
  assert.equal(r.boundary,'periodic');
  assert.ok(Math.abs(r.bulkMs-ref.bulkMs)<1e-10);
  assert.ok(r.history.every(v=>v.imbalance===0));
  assert.throws(()=>solveFvm(mesh,air,{initial:[{omega:0}]}),/omega/);
});

test('GPU 저장 한도, 취소와 양방향 면 수지 검증',async()=>{
  const {solveFvmGpu}=await import(flow+'fvm-gpu.js');
  const {fluxBalance}=await import(flow+'fvm.js');
  const mesh=await grid(),limited={limits:{maxStorageBuffersPerShaderStage:6}};
  assert.match((await solveFvmGpu(limited,mesh,air)).reason,/바인딩/);
  const aborted=await solveFvmGpu(limited,mesh,air,{signal:AbortSignal.abort()});
  assert.match(aborted.reason,/취소/);
  assert.equal(aborted.loads,undefined);
  assert.deepEqual(fluxBalance(2,[{owner:0,neighbour:1,massFlux:3}]),
    fluxBalance(2,[{owner:1,neighbour:0,massFlux:-3}]));
});

test('기울어진 격자의 최소제곱 복원과 면적 분해는 선형장에 정확하다',async()=>{
  const {readMesh,geometryMetrics,firstCellDistance,leastSquares}=await import(flow+'fvm-mesh.js');
  for(const n of [3,5,7]){
    const raw=await grid('channel',[n,n,2]);
    const shear=p=>[p[0]+.2*p[1],p[1],p[2]];
    raw.vertices=raw.vertices.map(shear);
    for(const c of raw.cells)c.center=shear(c.center);
    assert.throws(()=>readMesh(raw,{geometryId:'channel'}));
    const mesh=readMesh(raw,{geometryId:'channel',nonOrthogonal:true});
    const m=geometryMetrics(mesh);
    assert.ok(m.nonOrthogonality>10&&m.invalidIds.length===0);
    const g=([x,y,z])=>x-2*y+3*z;
    const grad=leastSquares(mesh,mesh.cells.map(a=>g(a.center)),f=>g(f.center));
    for(const [a,b,c] of grad)assert.ok(Math.hypot(a-1,b+2,c-3)<1e-12);
    for(const f of mesh.faces)assert.ok(f.parallel.every((v,j)=>Math.abs(v+f.perp[j]-f.areaVector[j])<1e-12));
    mesh.cells[0].wallDistance=0;
    assert.ok(geometryMetrics(mesh).invalidIds.length);
  }
  assert.equal(firstCellDistance(1,1e-5,.5),2e-5);
});

test('GPU 상주 채널 후보는 완전 발달 층류와 다른 경계조건을 구별한다',async()=>{
  const {channelLayout}=await import(flow+'fvm-resident.js');
  const mesh=await grid('channel',[4,8,2]);
  const input={...air,inletPressurePa:2.012};
  const options={turbulent:false};
  const out=channelLayout(mesh,input,options);
  assert.deepEqual(out.counts,[4,8,2]);
  assert.throws(()=>channelLayout(mesh,input,{}));
  assert.throws(()=>channelLayout(mesh,air,options));
  mesh.faces.find(f=>f.type==='wall').load=false;
  assert.throws(()=>channelLayout(mesh,input,options));
});

test('제한된 2차 재구성은 수렴한 1차 해에서만 다시 시작한다',async()=>{
  const {solveFvm}=await import(flow+'fvm.js');
  const mesh=await grid('plate',[4,8,2]);
  const limit=solveFvm(mesh,air,{secondOrder:true,iterations:1});
  assert.equal(limit.order,1);
  const r=solveFvm(mesh,air,{secondOrder:true});
  assert.equal(r.order,2);
  assert.equal(r.firstOrder.status,'pass');
  assert.ok(r.cells.every(c=>c.k>0&&c.omega>0));
  assert.equal(r.conditions.relax,undefined);
});
