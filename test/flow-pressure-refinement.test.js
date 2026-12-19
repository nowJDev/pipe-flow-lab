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
