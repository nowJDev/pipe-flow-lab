// 벽면 표본 가중치, 방향별 반경, 세대 간 메모리와 소유권을 검증한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import {PlaneGeometry} from 'three';
import {surfaceStudy} from '../src/simulation/flow/surface-study.js';
import {domain} from '../src/simulation/flow/domain.js';
import * as wall from '../src/simulation/flow/wall-pressure.js';
import * as tiles from '../src/simulation/flow/tile-study.js';
import {runOptions} from '../src/simulation/flow/adaptive.js';

test('P67 같은 격자의 밀도만 바뀌면 계수만 재사용하고 주소 또는 법선 변경을 검출한다',async()=>{
  const grid=domain(null,270,8),geometry=new PlaneGeometry(.05,.05);
  const map=Int32Array.from({length:grid.size},(_,i)=>i);
  const level={grid,rho:new Float64Array(grid.size).fill(1),packed:{map}};
  const opts={surfaceMode:'wall',study:{wallBackend:'cpu'},steps:10,planEpoch:1};
  const sample=()=>surfaceStudy(level,geometry,opts);
  const a=await sample();
  level.rho.fill(1.001);
  const b=await sample();
  assert.equal(b.summary.gpu.cacheHits,a.summary.valid);
  assert.ok(b.Cp[0]>a.Cp[0]);
  map.fill(-1);
  assert.equal((await sample()).summary.valid,0);
  map.set(Int32Array.from({length:map.length},(_,i)=>i));
  await sample();
  geometry.rotateX(Math.PI);
  assert.equal((await sample()).summary.gpu.cacheHits,0);
});

test('P68 512셀 12.8셀 반경은 잘리지 않고 예산에 따라 묶음을 분할한다',()=>{
  const support=wall.planSupport({D:1,h:1/512,rNormal:.025,rTangent:.02,budget:2**23});
  assert.equal(support.radius,12.8);
  assert.ok(support.batchSize>0&&support.batchSize<1024);
  assert.throws(()=>wall.planSupport({D:1,h:1/512,rNormal:.025,rTangent:.02,budget:1}),/예산/);
  const o={support:'physical',radiusOverD:.025,tangentOverD:.02,wallBackend:'gpu'};
  const opts=runOptions({schemaVersion:'4.0',requestedGrid:'local',surfaceMode:'wall',requestedGeometry:'detail',
    blockMode:'tiles',maxD:512,study:{...o,levels:[64,128,256,512],refinement:'owned'}});
  assert.equal(opts.study.radiusOverD,.025);
  const grid=domain(null,270,8),sample={pointD:[0,0,0],normal:[0,0,1],partId:'plate'};
  grid.D=512;
  const st=wall.wallStencil({grid},sample,o);
  assert.ok(st.points.some(p=>p[2]>.96));
  assert.ok(st.points.every(p=>p[2]>0&&Math.hypot(...p)<=1+1e-7));
  assert.ok(Math.abs(st.weights.reduce((s,w,i)=>s+w*(5-Math.hypot(...st.points[i])**2),0)-5)<1e-8);
});

test('P69 이전 세대·준비·실행 중 고유 할당을 합산하고 바인딩 한도를 구분한다',()=>{
  const shared={space:'host',bytes:64},old={live:[shared,{space:'gpu',bytes:256}]};
  const plan={live:[shared,{space:'gpu',bytes:128}],prepare:[{space:'host',bytes:16}],solve:[{space:'host',bytes:24}]};
  const r=tiles.estimatePeak(old,plan);
  assert.deepEqual([r.hostBytes,r.gpuBytes,r.fits],[88,384,true]);
  for(const limits of [{hostBudget:87},{gpuBudget:383},{maxStorageBufferBindingSize:255}])
    assert.equal(tiles.estimatePeak(old,plan,limits).fits,false);
});
