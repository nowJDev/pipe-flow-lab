// 이동 분포의 평형과 가속, 벽 반사, 물리량 및 수지의 일관성을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCase} from '../src/simulation/flow/benchmarks.js';
import {buildD2Case,d2Lattice,d2Weights} from '../src/simulation/flow/d2q9.js';
import {lattice,weights} from '../src/simulation/flow/lbm.js';
import {collisionRates,resolveConditions} from '../src/simulation/flow/conditions.js';

const close=(a,b,tol=1e-12)=>assert.ok(Math.abs(a-b)<=tol,`${a} ≠ ${b}`);
async function create(d2,options,config={}) {
  const c=d2?buildD2Case(10,options):buildCase('dfg',10,options);
  Object.assign(c.config,config);
  return d2?d2Lattice(null,c.grid,c.config):lattice(c.grid,c.config);
}

for(const d2 of [true,false]) for(const collision of ['bgk','trt']){
  test(`${d2?'D2':'D3'} ${collision} · 정지, 가속 및 반사 후 이동 분포를 물리 분포로 복원한다`,async()=>{
    const options={storage:'f64',collision,wallRule:'quadratic',inletRule:'face'};
    const [a,b]=await Promise.all(['raw','shifted'].map(population=>create(d2,{...options,population},{ramp:4})));
    const {size:n,solid}=a.grid,w=d2?d2Weights:weights;
    assert.ok(b.populations.every(x=>x===0));
    for(let t=0;t<7;t++){
      a.step();b.step();
      for(let k=0;k<n;k++)if(!solid[k]){
        close(a.rho[k],b.rho[k]);
        for(let j=0;j<3;j++)close(a.velocity[3*k+j],b.velocity[3*k+j]);
        for(let j=0;j<w.length;j++){
          const i=d2?j*n+k:k*w.length+j;
          close(a.populations[i],b.populations[i]+w[j]);
        }
      }
      const forces=b.takeLoads();
      a.takeLoads().forEach((v,i)=>close(v,forces[i]));
    }
  });
}

test('이동 MRT와 교환 미검증 다중 격자, 알 수 없는 표현을 거절한다',()=>{
  assert.throws(()=>collisionRates({population:'shifted',collision:'mrt'},.6));
  assert.throws(()=>collisionRates({population:'bad'},.6));
  assert.throws(()=>collisionRates({population:null},.6));
  assert.throws(()=>collisionRates({forceMode:null},.6));
  assert.throws(()=>resolveConditions({solver:{population:'shifted'}},[10,20]));
});

test('D2Q9 WGSL은 이동 분포의 정지항과 밀도 증분을 한 번 반영한다',async()=>{
  const {d2Shader}=await import('../src/simulation/flow/d2q9-gpu.js');
  const code=d2Shader({population:'shifted'});
  assert.match(code,/let r=1\.\+dr/);
  assert.match(code,/let delta=a\+reflected/);
  assert.doesNotMatch(code,/\(a-w\)/);
  assert.doesNotMatch(d2Shader({}),/let r=1\.\+dr/);
});

test('D3Q19의 충돌, 복사층과 작업 그룹을 선택한 변형에 맞게 컴파일한다',async()=>{
  const {flowShader,wgsl}=await import('../src/simulation/flow/shader.js');
  for(const collision of ['bgk','trt']){
    const rates=collisionRates({collision},.6);
    const shifted=flowShader(rates,false,false,{population:'shifted',workgroupSize:64});
    assert.match(shifted,/r=1\.\+dr/);
    assert.match(shifted,/@workgroup_size\(64\)/);
    assert.doesNotMatch(shifted,/return w\*h\.x\*\(1\./);
  }
  assert.equal(flowShader({collision:'bgk'}),wgsl);
});

test('열린 벽의 정지항과 기준점 모멘트를 유효 스텝마다 한 번 복원한다',async()=>{
  const {loadPlan}=await import('../src/simulation/flow/loads.js');
  for(const population of ['raw','shifted']){
    const {grid}=buildCase('dfg',10,{population,forceMode:'centered'});
    const {offsets}=grid.boundary;
    grid.active=new Uint8Array(grid.size);
    grid.active[offsets.findIndex(v=>v>0)-1]=1;
    const plan=loadPlan(grid,[1,0,0]);
    const raw=loadPlan({...grid,solver:{}},[1,0,0]);
    const f=Float64Array.from({length:grid.size*19},(_,i)=>weights[i%19]);
    const g=population==='shifted'?new Float64Array(f.length):f;
    for(let i=0;i<3;i++){raw.add(f);plan.add(g);}
    const expected=raw.take();
    assert.ok(Math.abs(expected[5])>0);
    plan.reference.forEach((v,i)=>close(3*v,expected[i]));
    plan.take().forEach((v,i)=>close(v,expected[i]));
    assert.deepEqual(plan.take(),[0,0,0,0,0,0]);
  }
});

test('정지항을 분리한 127·128·129개 링크를 여섯 성분으로 재생한다',async()=>{
  const {replay}=await import('../scripts/replay-loads.js');
  for(const n of [127,128,129]){
    const samples=new Float32Array(6*n*3).fill(.125);
    samples[0]+=.0001;
    const result=replay(samples,n,new Float64Array(6*n).fill(.125));
    assert.deepEqual(result.centered,result.reference);
  }
});

for(const d2 of [true,false])test(`${d2?'D2':'D3'} · 복사층 수송과 반사 결손, 정지 성분 보정량을 분리한다`,async()=>{
  for(const population of ['raw','shifted'])for(const wallRule of ['bfl','conservative']){
    const sim=await create(d2,{storage:'f64',collision:'trt',population,wallRule},{ramp:4,trackMass:true});
    const {size,nx}=sim.grid;
    // 왼쪽 아래 모서리에서 +x는 들어오고 +x,+y는 아래벽 외부에서만 올 수 있다.
    const at=(i,k)=>d2?size*i+k:19*k+i;
    sim.populations[at(1,0)]+=.00001;
    sim.populations[at(d2?7:9,0)]+=.001;
    sim.step();
    const first=sim.massBalance();
    close(first.boundary,.00001);
    close(first.residual,0,1e-9);
    for(let i=0;i<8;i++)sim.step();
    const m=sim.massBalance();
    assert.equal(m.steps,9);
    assert.ok(Math.abs(m.wallRaw)>1e-6);
    close(m.wall,wallRule==='bfl'?m.wallRaw:0);
    close(m.residual,0,1e-9);
    sim.populations[at(0,nx+2)]+=.01;
    sim.step();
    close(sim.massBalance().residual,.01,1e-9);
  }
});

test('D2Q9·D3Q19의 TRT 두 Λ와 무효 이완율, 이동 분포의 동률 BGK 환원을 검증한다',async()=>{
  for(const lambda of [3/16,1/4]){
    const t=.62;
    const rates=collisionRates({collision:'trt',lambda},t);
    close(1/rates.shear,t);
    close((1/rates.odd-.5)*(t-.5),lambda);
  }
  for(const t of [NaN,Infinity,.5,'0.65'])assert.throws(()=>collisionRates({},t));
  assert.throws(()=>collisionRates({lattice:'d2q9',collision:'mrt'},.6));
  for(const d2 of [false,true]){
    const base={population:'shifted',storage:'f64',wallRule:'conservative'};
    const a=await create(d2,base,{ramp:4});
    const b=await create(d2,{...base,collision:'trt',lambda:.06**2},{ramp:4});
    for(let i=0;i<5;i++){a.step();b.step();}
    a.velocity.forEach((v,i)=>close(v,b.velocity[i]));
  }
});

test('초기 균일 속도와 정지 분포의 물리 밀도 및 운동량을 복원한다',async()=>{
  for(const d2 of [true,false]){
    const a=await create(d2,{population:'shifted',storage:'f64'},{ramp:0});
    const n=a.grid.size;
    const f=i=>a.populations[d2?i*n+1:19+i];
    const vx=d2?f(1)-f(2)+f(5)-f(6)+f(7)-f(8):f(1)-f(2)+f(7)-f(8)+f(9)-f(10)+f(11)-f(12)+f(13)-f(14);
    close(vx,.04);
    close(a.velocity[3],vx);
    close(a.rho[1],1);
  }
});

test('보존형 반사가 음수 정지 분포를 만들면 두 해석기 모두 거부한다',async()=>{
  for(const d2 of [true,false]){
    const sim=await create(d2,{wallRule:'conservative',population:'shifted',storage:'f64'});
    const {boundary:b}=sim.grid;
    const k=d2?b.map.findIndex(v=>v>0&&v!==0xffffffff):b.offsets.findIndex(v=>v>0)-1;
    sim.populations[d2?k:19*k]=-.46;
    assert.throws(()=>sim.step(),/음수/);
  }
});

test('평판 채널에서 분포를 이동해도 속도와 하중, 보존형 수지를 재현한다',async()=>{
  const {channel}=await import('../src/simulation/flow/plates.js');
  const solver={wallRule:'conservative',collision:'trt'};
  const a=channel(.25,.25,solver),b=channel(.25,.25,{...solver,population:'shifted'});
  close(a.error,b.error,1e-10);
  close(a.load,b.load);
  close(b.massBalance.wall,0);
  close(b.massBalance.residual,0);
});

test('20셀 CPU 기준에서 동일 시각의 하중과 압력차를 원래 분포와 대조한다',async()=>{
  const {probe}=await import('../src/simulation/flow/observation.js');
  for(const d2 of [true,false]){
    const run=async population=>{
      const solver={population,forceMode:'centered',storage:'f64',uLat:.02,collision:'trt'};
      const {grid,config}=d2?buildD2Case(20,solver):buildCase('dfg',20,solver);
      config.ramp=3;
      const sim=d2?await d2Lattice(null,grid,config):lattice(grid,config);
      for(let i=0;i<6;i++)sim.step();
      return [...sim.takeLoads(),probe(grid,k=>sim.rho[k],solver.uLat,'linear')];
    };
    const a=await run('raw'),b=await run('shifted');
    a.forEach((v,i)=>close(v,b[i]));
  }
});
