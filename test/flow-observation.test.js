// flow-observation 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as o from '../src/simulation/flow/observation.js';
import {buildCase,pressureDrop} from '../src/simulation/flow/benchmarks.js';

test('원통의 유체 측 표본과 SI 단위 압력, 외삽과 결측',()=>{
  const {grid:g}=buildCase('dfg',10);
  const rho=Float64Array.from({length:g.size},(_,k)=>1+1e-5*(k%g.nx-.5)**2);
  const at=k=>rho[k],expected=1e-5*(15**2-25**2)*25/3;
  for(const method of ['quadratic','both'])assert.ok(Math.abs(o.probe(g,at,.04,method)-expected)<1e-11);
  assert.ok(Math.abs(o.probe(g,at,.04,'linear')-pressureDrop(g,rho))<1e-11);
  assert.ok(Math.abs(o.probe(g,at,.02,'both')-4*expected)<1e-11);
  rho[g.index(15,19,0)]=NaN;
  assert.equal(o.probe(g,at,.04,'linear'),null);
});
test('독립 유출 잔차는 내부 세 번째 표본을 사용한다',()=>{
  const {grid}=buildCase('dfg',10);
  const sim={grid,velocity:new Float64Array(3*grid.size),rho:new Float64Array(grid.size).fill(1)};
  assert.equal(o.faceResidual(sim,.02),0);
  sim.velocity[3*(grid.nx-4)+1]=1;
  assert.ok(Math.abs(o.faceResidual(sim,.02)-.02)<1e-14);
});
test('공통 시각은 격자 속도별 스텝을 바꾼다',()=>{
  for(const u of [.02,.04]){
    const c=o.schedule(20,u,160);
    assert.equal(c.maxSteps*u/20,160);assert.equal(c.period*u/20,.16);
  }
});
test('평균창은 지연, 중복·누락·구간 실패와 압력 진동을 처리한다',()=>{
  const watch=o.windowMonitor(4,'precision');
  const s={Cd:5,Cl:.01,Cs:0,Cm:.2,pressure:.117,residual:1e-6,fluxImbalance:.0004};
  for(let i=1;i<=9;i++)assert.equal(watch(4*i,s).stable,false);
  assert.equal(watch(36,s).count,9);
  assert.equal(watch(40,{...s,pressure:.13}).stable,false);
  assert.equal(watch(48,s).count,1);
  for(let i=13;i<=21;i++)watch(4*i,s);
  const full=watch(84,s);
  assert.equal(full.samples.length,10);
  assert.equal(full.samples[0].end,48);
  assert.equal(full.samples.at(-1).pressure,s.pressure);
  assert.equal(full.stable,true);assert.ok(full.stats.Cl.sd<1e-14);
  assert.equal(watch(88,{...s,fluxImbalance:.002}).stable,false);
  assert.equal(watch(92,{...s,Cl:NaN}).count,0);
});

import {buildD2Case,d2Directions} from '../src/simulation/flow/d2q9.js';
test('축방향 원점 이동 후 원통 교점과 이차장 탐침은 물리 좌표에 고정된다',()=>{
  for(const originShift of [0,.25,.5]){
    const {grid:g}=buildD2Case(10,{storage:'f64',originShift,intersectionRule:'stable'});
    const at=k=>1+1e-5*(k%g.nx-.5+originShift)**2;
    const pressure=o.probe(g,at,.04,'both');
    assert.ok(Math.abs(pressure-1e-5*(15**2-25**2)*25/3)<1e-11);
    for(const [k,row] of g.boundary.map.entries())if(row&&row!==0xffffffff){
      for(let i=1;i<=8;i++){
        const q=g.boundary.qGeom[row+i-2];
        if(!q)continue;
        const x=k%g.nx-.5+originShift+q*d2Directions[i][0];
        const y=Math.floor(k/g.nx)+.5+q*d2Directions[i][1];
        assert.ok(Math.abs(Math.hypot(x-20,y-20)-5)<1e-12);
      }
    }
  }
  assert.throws(()=>buildD2Case(10,{originShift:1}));
});
