// flow-study-panel 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gridSummary} from '../src/dfg-controls.js';
import {validationData} from '../src/guide/evidence.js';
import {accept} from '../src/guide/progress.js';
test('공통 거리의 작은 오차는 벽면 합격으로 표시하지 않는다',()=>{
 const label=gridSummary({surfaceStudy:{mode:'offset',status:'diagnostic',mae:.004,coverage:.95,
  count:4,valid:3,commonCount:2,areaD2:2,commonAreaD2:1,byPart:{spoiler4:{count:2,valid:0}}}});
 assert.match(label,/공통 거리/);assert.match(label,/spoiler4/);assert.doesNotMatch(label,/통과/);
});
test('세대 역전과 압력 결과 재사용을 막는다',()=>{
 const state={flow:{jobId:2,planEpoch:1,surfaceStudy:{count:12}}};
 assert.ok(accept(state,{channel:'flow',kind:'selected',jobId:2,planEpoch:2}));
 assert.ok(!state.flow.surfaceStudy);
 assert.equal(accept(state,{channel:'flow',kind:'flowSnapshot',jobId:2,planEpoch:1}),false);
 const x=validationData({rows:[{d:40,reasons:['Cl 범위'],metrics:[]}],suiteStatus:'fail'});
 assert.match(x.note,/Cl 범위/);
});
