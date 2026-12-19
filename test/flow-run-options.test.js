// flow-run-options 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {runOptions} from '../src/simulation/flow/adaptive.js';
test('일반 해석 요청과 복구용 기본값을 분리한다',()=>{
 const base={requestedGrid:'local',requestedGeometry:'detail',maxD:128,schemaVersion:'3.0'};
 assert.equal(runOptions({}).surfaceMode,'vertex');
 const request={...base,surfaceMode:'offset',distancesOverD:[.01,.02],blockMode:'tiles',dispatch:'indirect'};
 assert.equal(runOptions(request).dispatch,'indirect');
 for(const change of [{schemaVersion:'2.0'},{distancesOverD:[]},{distancesOverD:[0]},{maxD:256},{population:'shifted'},{surfaceMode:'bad'},{dispatch:'bad'}])
   assert.throws(()=>runOptions({...request,...change}));
});
