// DFG 전용 D2Q9의 평형·경계·단위 폭 힘과 자원 한도를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCase,pressureDrop,outletResidual} from '../src/simulation/flow/benchmarks.js';
import {directions,weights,lattice} from '../src/simulation/flow/lbm.js';
import {buildD2Case,d2Lattice,d2Force,d2Directions as dirs,d2Weights as w,d2Opposite as opp,d2Budget} from '../src/simulation/flow/d2q9.js';

const near=(a,b,t=1e-12)=>assert.ok(Math.abs(a-b)<=t,a+' vs '+b);

test('D3Q19를 평면에 투영하면 9방향의 가중치, 2차 모멘트, 역방향과 일치한다',()=>{
  assert.equal(w.length,9);
  near(w.reduce((s,v)=>s+v,0),1);
  near(w.reduce((s,v,i)=>s+v*dirs[i][0]**2,0),1/3);
  near(w.reduce((s,v,i)=>s+v*dirs[i][1]**2,0),1/3);
  dirs.forEach(([x,y],i)=>{
    near(dirs[opp[i]][0],-x);near(dirs[opp[i]][1],-y);
    near(w[i],directions.reduce((s,[a,b],j)=>s+(x===a&&y===b?weights[j]:0),0));
  });
});

test('DFG 80·160셀의 두 복사층과 스텝 묶음만큼의 메모리를 미리 검사한다',()=>{
  assert.throws(()=>buildD2Case(30));
  assert.throws(()=>buildD2Case(10,{collision:'mrt'}));
  const limits={maxStorageBufferBindingSize:128*2**20,maxBufferSize:256*2**20,minUniformBufferOffsetAlignment:256,
    maxStorageBuffersPerShaderStage:8,maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxComputeWorkgroupsPerDimension:65535};
  for(const d of [80,160]){
    const {grid,config}=buildD2Case(d,{uLat:.02});
    assert.equal(grid.size,(22*d+2)*(41*d/10));
    near(config.conditions.reference.areaOverD2,1/d);
    near(config.conditions.levels[0].dtS,.01/d);
    assert.equal(config.period,8*d);
    const b=d2Budget(grid,limits);
    assert.equal(b.distributions,2*grid.size*9*4);
    assert.ok(b.params<=256*256);
    assert.ok(b.total>b.distributions);
    assert.equal(d2Budget(grid,{...limits,maxStorageBufferBindingSize:b.distributions/2}).total,b.total);
    assert.throws(()=>d2Budget(grid,{...limits,maxStorageBufferBindingSize:b.distributions/2-4}),/한도/);
  }
});

test('가속과 첫 하중 구간에서 한 층 D3Q19와 D2Q9의 밀도, 모서리 속도와 벽 힘이 일치한다',async()=>{
  const a=buildCase('dfg',10),b=buildD2Case(10);
  const ref=lattice(a.grid,a.config),sim=await d2Lattice(null,b.grid,b.config);
  const {nx,ny,size}=b.grid;
  for(let step=1;step<=840;step++){
    ref.step();sim.step();
    if(![1,800,840].includes(step))continue;
    let dr=0,du=0;
    for(let k=0;k<size;k++){
      dr=Math.max(dr,Math.abs(ref.rho[k]-sim.rho[k]));
      for(let i=0;i<3;i++)du=Math.max(du,Math.abs(ref.velocity[3*k+i]-sim.velocity[3*k+i]));
    }
    near(dr,0,1e-5);near(du,0,1e-5);
    for(const k of [1,nx-2,(ny-1)*nx+1,ny*nx-2])near(ref.velocity[3*k],sim.velocity[3*k],1e-6);
    near(pressureDrop(a.grid,ref.rho),pressureDrop(b.grid,sim.rho),1e-4);
    assert.ok(outletResidual(sim,.02)<1e-10);
  }
  const f=ref.takeLoads(),s=sim.takeLoads();
  f.forEach((v,j)=>near(v,s[j],.0002));
  assert.ok(s[0]>0);
  assert.deepEqual(sim.takeLoads(),[0,0,0,0,0,0]);
});

test('TRT 동일 이완율은 BGK로 환원되고 배정밀도는 교점부터 적용된다',async()=>{
  const a=buildD2Case(10,{storage:'f64',wallRule:'quadratic',inletRule:'face'});
  const b=buildD2Case(10,{storage:'f64',wallRule:'quadratic',inletRule:'face',collision:'trt',lambda:.06**2});
  const s=await d2Lattice(null,a.grid,a.config),t=await d2Lattice(null,b.grid,b.config);
  assert.ok(a.grid.boundary.q instanceof Float64Array);
  assert.ok(a.grid.boundary.q.some(x=>Math.fround(x)!==x));
  for(let i=0;i<40;i++){s.step();t.step();}
  s.rho.forEach((v,i)=>near(v,t.rho[i]));
  await assert.rejects(d2Lattice({},a.grid,a.config),/f64/);
});

test('닫힌 원통의 링크별 정지 평형 항은 모든 해상도에서 합력과 모멘트가 0이다',()=>{
  for(const d of [10,20,40,80,160]){
    const {grid}=buildD2Case(d);
    const {boundary:b}=grid;
    const rest=new Float64Array(b.q.length);
    for(const {slot,j} of b.links)rest[slot]=2*w[j];
    d2Force(b,rest).forEach(v=>near(v,0));
    const sparse=new Float64Array(b.q.length*2);
    for(let i=0;i<rest.length;i++)sparse[i*2]=rest[i];
    assert.deepEqual(d2Force(b,sparse,2),d2Force(b,rest));
  }
});

test('CPU는 GPU 보상 합산을 요청한 설정을 거부하고 격자별 이완율을 공유한다',async()=>{
  const {grid,config}=buildD2Case(10,{accumulation:'kahan',collision:'trt'});
  near(config.conditions.levels[0].odd,1/(.5+(3/16)/.06));
  await assert.rejects(d2Lattice(null,grid,config),/합산/);
  assert.throws(()=>buildD2Case(10,{lattice:'d3q19'}));
  const half=buildD2Case(10,{wallRule:'half'}).grid.boundary;
  assert.ok(half.links.every(({slot})=>half.q[slot]===.5));
  assert.ok(half.links.some(({slot})=>half.qGeom[slot]!==half.q[slot]));
});
