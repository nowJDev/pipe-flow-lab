// flow-pressure-refinement 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as adaptive from '../src/simulation/flow/adaptive.js';
test('공통 압력 오차와 결측을 다음 레벨 유체 쪽에 우선 배치한다',()=>{
 const sample=(id,y)=>({id,pointD:[0,y,0],normal:[1,0,0],partId:id});
 const now={samples:[sample('car0',.25),sample('mirror0',-.25)],d:64,rows:[{valid:[1,0],values:[.6,0]}]};
 const before={...now,d:32,rows:[{valid:[1,1],values:[.5,1]}]};
 const grid={basis:{local:(...v)=>v},boundary:{hitsById:{mirror0:1,car0:80}}};
 const p=adaptive.pressureRefinement(grid,before,now,1);
 assert.deepEqual(p.tiles,[[8,-32,0]]);
 assert.equal(p.d,128);assert.equal(p.selected,1);
 assert.equal(adaptive.pressureRefinement(grid,before,now,0).selected,0);
});

import { BoxGeometry, PlaneGeometry } from 'three';
import { domain } from '../src/simulation/flow/domain.js';
import { wallStencil } from '../src/simulation/flow/wall-pressure.js';
import { surfaceStudy } from '../src/simulation/flow/surface-study.js';
import { errorFocus, reduceOptionalTiles } from '../src/simulation/flow/tile-study.js';

test('교점 없는 부품은 유체 쪽 완충 타일과 별도로 삼각형이 있는 타일을 보호한다',()=>{
 const g=domain(null,270,16);
 g.boundary={hitsById:{fin:0},tree:{parts:[{id:'fin',geometry:new BoxGeometry(.02,.02,.02)}]}};
 const sample={id:'1',pointD:[0,0,0],normal:[1,0,0],areaD2:1,partId:'fin'};
 const a={d:64,samples:[sample],rows:[{valid:[0]}]};
 const b={...a,d:128};
 const focus=errorFocus(g,a,b,1,128,true);
 assert.equal(focus.required.length,8);
 assert.ok(focus.required.some(p=>p.join(',')==='-8,-8,-8'));
 assert.equal(focus.tiles.length,1);
 assert.equal(errorFocus(g,a,b,1,128).required,undefined);
});

test('두 층뿐인 곳에서만 같은 쪽 이웃을 늘리고 막힌 벽을 관통하지 않는다',()=>{
 const grid=domain(null,270,8);
 const p={partId:'fin',pointD:[0,0,0],normal:[0,0,1]};
 grid.active=new Uint8Array(grid.size).fill(1);
 const layer=grid.nx*grid.ny;
 grid.active.fill(0,18*layer,19*layer);
 assert.equal(wallStencil({grid},p).order,1);
 const st=wallStencil({grid},p,{expand:true});
 assert.equal(st.order,2);
 assert.ok(st.radiusOverD*8>3.2&&st.radiusOverD*8<=5);
 assert.ok(st.residual<1e-6);
 assert.ok(st.indices.every(k=>k>=16*layer&&grid.active[k]));
 grid.boundary={tree:{blocked:()=>true}};
 assert.equal(wallStencil({grid},p,{expand:true}),null);
});

test('벽면·부품의 결측 사유, 소유 레벨과 중간점 대체 이력을 남긴다',async()=>{
 const grid=domain(null,270,8),geometry=new PlaneGeometry(.04,.04);
 grid.boundary={hitsById:{mesh:8},fallbackById:{mesh:2},tree:{blocked:()=>true}};
 const {summary}=await surfaceStudy({grid,rho:new Float32Array(grid.size).fill(1)},geometry,
   {surfaceMode:'wall',steps:2128,study:{expand:true,wallBackend:'cpu'}});
 const p=summary.byPart.mesh;
 assert.equal(p.wallD,8);
 assert.equal(p.linkFallbackRate,.25);
 assert.equal(p.invalidByReason.blocked,p.count);
 assert.equal(p.valid,0);
});

test('보호 정련은 희소 타일에만 적용하고 고정 물리 반경과 자동 확장을 섞지 않는다',()=>{
 const job={schemaVersion:'4.0',requestedGrid:'local',surfaceMode:'wall',requestedGeometry:'detail',
   blockMode:'tiles',maxD:128,study:{refinement:'protected',expand:true}};
 assert.equal(adaptive.runOptions(job).study.expand,true);
 assert.throws(()=>adaptive.runOptions({...job,blockMode:'box'}));
 assert.throws(()=>adaptive.runOptions({...job,study:{...job.study,support:'physical',radiusOverD:.025}}));
});

test('예산 초과 시 필수 벽 영역을 보존하고 선택 타일만 절반씩 0까지 줄인다',()=>{
  const all={d:256,selected:32,required:[[0,0,8]],tiles:[[8,8,0]],missingIds:['mirror0']};
  const e={code:'grid-budget',message:'호스트 초과'};
  assert.equal(reduceOptionalTiles(all,Error('장치 손실')),null);
  const half=reduceOptionalTiles(all,e);
  assert.equal(half.selected,16);
  assert.equal(half.required,all.required);
  assert.equal(half.tiles,all.tiles);
  let mandatory=half;
  for(const n of [8,4,2,1,0]){
    mandatory=reduceOptionalTiles(mandatory,e);
    assert.equal(mandatory.selected,n);
    assert.equal(mandatory.required,all.required);
  }
  assert.equal(mandatory.selected,0);
  assert.equal(mandatory.budgetAttempts.length,6);
  assert.equal(reduceOptionalTiles(mandatory,e),null);
  assert.equal(all.selected,32);
});

import * as tiles from '../src/simulation/flow/tile-study.js';
test('예비·정식 세대가 달라도 실제 타일이 같으면 같은 배치로 판정한다',()=>{
  const layout=[{D:16,size:320},{D:32,size:1600,planEpoch:1,tiles:[{coord:[0,0,0]},{coord:[8,0,0]}]}];
  const id=tiles.wallPlanId(layout);
  layout[1].planEpoch++;
  layout[1].tiles.reverse();
  assert.equal(tiles.wallPlanId(layout),id);
  layout[1].tiles[0].coord[0]=16;
  assert.notEqual(tiles.wallPlanId(layout),id);
});
test('창문·등화와 팬 블레이드는 해석 부품에 포함된 외피와 구분한다',()=>{
  assert.ok(tiles.displayOnlyParts('car').includes('등화'));
  assert.ok(tiles.displayOnlyParts('plane').includes('팬 블레이드'));
  assert.deepEqual(tiles.displayOnlyParts('sphere'),[]);
});
