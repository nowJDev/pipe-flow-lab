// 상세 벽면 해석의 부품 소유권과 수치 판정을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as mesh from '../src/simulation/flow/mesh-boundary.js';
import * as study from '../src/simulation/flow/surface-study.js';
import { wallWeights, wallStencil } from '../src/simulation/flow/wall-pressure.js';

test('개별 부품의 대체율은 중복 이웃과 다른 부품에 무관하다',()=>{
  const b={tree:{parts:[{id:'car0'},{id:'car2'}]},offsets:[0,10,14],
    partIds:[...Array(10).fill(0),1,1,1,1],flags:[...Array(10).fill(0),2,0,0,3]};
  assert.equal(mesh.localFallback(b,[0,1,0,1],'car2'),.5);
  assert.equal(mesh.localFallback(b,[0,1],'car0'),0);
  assert.equal(mesh.localFallback(b,[0],'car2'),null);
});

function record(d,values,order=['a','b']){
  return {mode:'wall',steps:2128,d,stable:true,byPart:{a:{},b:{}},samples:order.map(id=>({
    id,partId:id,areaD2:id==='a'?1:3,side:1,pointD:[0,0,0],normal:[1,0,0]})),
    rows:[{distanceOverD:0,values,valid:[1,1],reasons:[]}]};
}
test('부호·면적·기여율·안정성은 표본 순서에 무관하다',()=>{
  const a=record(64,[0,0]),b=record(128,[-.02,.04],['b','a']);
  const s=study.compareSurfaces(a,b);
  assert.equal(s.mae,.025);
  assert.ok(Math.abs(s.bias+.005)<1e-10);
  assert.equal(s.p95,.04);
  assert.ok(Math.abs(s.byPart.a.contribution-.4)<1e-10);
  assert.deepEqual(study.pairWallSamples(a,b).map(p=>p.deltaCp),[-.02,.04]);
  assert.equal(study.compareSurfaces({...a,stable:false},b).status,'incomparable');
  assert.throws(()=>study.compareSurfaces(a,record(128,[1,1],['a','a'])),/중복/);
});

test('반사 이웃이 가려지거나 영역 밖이면 기하 교점과 계산 위치를 분리한다',()=>{
  const grid={nx:4,ny:4,nz:4,solid:new Uint8Array(64),active:new Uint8Array(64).fill(1)};
  const reason=k=>mesh.reflectionReason(grid,k,[1,0,0],.25,false);
  assert.equal(reason(20),'outside');
  grid.active[20]=0;
  assert.equal(reason(21),'inactive');
  grid.active[20]=1;
  assert.equal(reason(21),null);
  assert.equal(mesh.reflectionReason(grid,21,[1,0,0],.25,true),'occluded');
  assert.equal(mesh.reflectionReason(grid,21,[1,0,0],.5,true),null);
});

import { domain } from '../src/simulation/flow/domain.js';
const plane={normal:[0,0,1],pointD:[0,0,0],partId:'plane'};
test('고정 물리 반경은 기존 순회 범위보다 큰 이웃도 사용한다',()=>{
  const grid=domain(null,270,8);
  const baseline=wallStencil({grid},plane);
  const fixed=wallStencil({grid},plane,{support:'physical',radiusOverD:.6});
  assert.ok(fixed.indices.length>baseline.indices.length);
  assert.equal(fixed.radiusOverD,.6);
  assert.throws(()=>wallStencil({grid},plane,{support:'physical',radiusOverD:10}),/반경/);
});
test('곡률이 크면 접선 이웃만 줄이고 평면의 절편을 유지한다',()=>{
  const grid=domain(null,270,8), a=wallStencil({grid},plane);
  const b=wallStencil({grid},{...plane,curvature:1},{frame:'curvature'});
  assert.ok(b.indices.length<a.indices.length);
  assert.ok(Math.abs(b.weights.reduce((x,y)=>x+y)-1)<1e-10);
});
test('정규화와 조건수 및 절편 교란 상한',()=>{
  const p=Array.from({length:40},(_,i)=>[Math.cos(i),Math.sin(i*.7),i/33+.5]);
  for(const lambda of [0,1e-8]){
    const {weights,condition,gain}=wallWeights(p,lambda);
    assert.ok(condition>=1&&Number.isFinite(condition));
    assert.ok(Math.abs(gain-weights.reduce((s,x)=>s+Math.abs(x),0))<1e-10);
    assert.ok(Math.abs(weights.reduce((s,w,i)=>s+w*(1+p[i][2]),0)-1)<1e-10);
  }
});

import { runOptions } from '../src/simulation/flow/adaptive.js';
test('4.0은 연구 옵션을 엄격히 구분한다',()=>{
  const job={schemaVersion:'4.0',population:'shifted',requestedGrid:'local',maxD:128,
    surfaceMode:'wall',requestedGeometry:'detail',study:{support:'physical',radiusOverD:.025}};
  assert.equal(runOptions(job).study.radiusOverD,.025);
  for(const study of [{levels:[128,64]},{frame:'other'},{support:'physical',radiusOverD:NaN},
    {audit:'light'},{collision:'mrt'},{exportPairs:1},{wrong:true}])assert.throws(()=>runOptions({...job,study}));
  assert.throws(()=>runOptions({...job,population:'raw',schemaVersion:'3.0'}));
});

import * as pressureGpu from '../src/simulation/flow/wall-pressure-gpu.js';
test('GPU 표면 배치의 주소, 빈 행과 끝 범위를 검사한다',()=>{
  for(const n of [1023,1024,1025]){
    const offsets=new Uint32Array(n+1);
    offsets[n]=1;
    const batch={offsets,cells:new Uint32Array([0]),weights:new Float32Array([1])};
    assert.equal(pressureGpu.validateRows(batch,2),n);
    assert.throws(()=>pressureGpu.validateRows({...batch,cells:[2]},2));
    offsets[n-2]=2;
    assert.throws(()=>pressureGpu.validateRows(batch,2));
  }
});

test('4.0 세분화에서 벽 해상도와 후류 해상도를 구분한다',()=>{
  const job={schemaVersion:'4.0',requestedGrid:'local',surfaceMode:'wall',requestedGeometry:'detail',
    blockMode:'tiles',maxD:256,study:{levels:[64,128,256]}};
  assert.equal(runOptions(job).study.levels.at(-1),256);
  assert.throws(()=>runOptions({...job,study:{wakeD:512}}));
  assert.equal(runOptions({...job,maxD:128,study:{wakeD:512}}).study.wakeD,512);
});

import { gridSummary } from '../src/dfg-controls.js';
test('벽면 연구의 하중, 비교 불가 사유와 후류 레벨을 구분한다',()=>{
  const text=gridSummary({wakeD:512,maxD:128,rows:[{d:128,loadStatus:'fail'}],
    refinementPlan:{maxD:256,status:'incomparable',reason:'필수 타일 부족'}});
  assert.match(text,/후류 512/);
  assert.match(text,/하중 미달/);
  assert.match(text,/필수 타일 부족/);
});

test('같은 정점에 양과 음의 차이를 투영해도 절댓값은 상쇄되지 않는다',()=>{
  const geometry={attributes:{position:{count:3}}};
  const samples=[1,2].map(()=>({areaD2:1,indices:[0,1,2],barycentric:[.2,.3,.5]}));
  const map=study.projectDifferences(geometry,samples,[{deltaCp:1},{deltaCp:-1}]);
  assert.equal(map.Cp[0],0);
  assert.equal(map.absolute[0],1);
});
test('오차 기반 후보는 예비 해의 세밀 격자에 한 번 재배치한다',async()=>{
  const {errorFocus}=await import('../src/simulation/flow/tile-study.js');
  const grid={boundary:{hitsById:{a:10,b:10}},basis:{local:(...p)=>p}};
  const r=errorFocus(grid,record(64,[0,0]),record(128,[.1,.2]),32,128);
  assert.equal(r.d,128);
  assert.equal(r.selected,1);
});

test('벽면 연구는 균일 미리보기와 지원하지 않는 후류 재배치를 거절한다',()=>{
  const base={schemaVersion:'4.0',requestedGrid:'local',surfaceMode:'wall',requestedGeometry:'detail',
    blockMode:'tiles',maxD:128,study:{}};
  for(const bad of [{requestedGrid:'uniform',blockMode:'box'},{maxD:16},
    {study:{wakeD:256,refinement:'error'}},{study:{levels:[128],refinement:'error'}}]){
    assert.throws(()=>runOptions({...base,...bad}));
  }
});

test('GPU 이웃 검산은 유효성·차수·원래 셀과 압축 주소를 모두 대조한다',()=>{
  const s={indices:[1,5],addresses:[3,4],order:2};
  assert.ok(study.sameStencil(null,null));
  assert.ok(study.sameStencil(s,structuredClone(s)));
  for(const t of [null,{...s,order:1},{...s,indices:[1]},{...s,addresses:[3,5]}])
    assert.equal(study.sameStencil(s,t),false);
});
test('GPU 면적 부분합 입력은 동일한 표본만 대응시키며 0과 결측을 구별한다',()=>{
  const a=record(64,[1,2]),b=record(128,[2,0],['b','a']);
  assert.deepEqual([...study.reductionInput(a,b.samples,b.rows[0],b.rows[0].values)],[3,0,1,-1]);
  b.rows[0].valid[0]=0;
  assert.deepEqual([...study.reductionInput(a,b.samples,b.rows[0],b.rows[0].values)],[0,0,1,-1]);
});

test('다단계 정련이 늘어나면 한 번 제출하는 바깥 스텝 수를 제한한다',async()=>{
  const {stepBatch}=await import('../src/simulation/flow/adaptive.js');
  assert.deepEqual([64,128,256,512].map(d=>stepBatch(d,false)),[16,16,8,4]);
  assert.equal(stepBatch(128,true),32);
  assert.equal(stepBatch(512,true),4);
});
test('벽면 카드에 레벨별 유효 면적, 하중과 검산 제외 사유를 남긴다',()=>{
  const text=gridSummary({rows:[{d:128,stable:true,levelAreas:[{d:128,valid:1.5,area:2}],
    wallStatus:'fail',mae:.025,Cd:.55,Cl:.03,loadStatus:'pass'}]});
  assert.match(text,/1.5000.*2.0000/);
  assert.match(text,/0.02500/);
  assert.match(text,/Cd 0.55000/);
});

import { projectProgress } from '../src/guide/progress.js';
test('하단 해설에서 시간 수렴과 벽면 목표 미달·비교 불가를 구분한다',()=>{
  const result=s=>projectProgress({flow:{backend:'webgpu',stage:'converged',steps:2128,
    maxSteps:2128,surfaceStudy:{mode:'wall',count:4,valid:4,...s}}})[0];
  assert.match(result({status:'fail',mae:.012}).detail,/벽면 미달.*0.01200/);
  assert.match(result({status:'incomparable',reason:'유효 면적 부족'}).detail,/비교 불가.*유효 면적 부족/);
});
