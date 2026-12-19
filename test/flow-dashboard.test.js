// flow-dashboard 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {accept} from '../src/guide/progress.js';
import {validationData} from '../src/guide/evidence.js';
import * as ui from '../src/validation-panel.js';
test('새 세대에서만 진행을 되감고 이전 세대는 무시한다',()=>{
 const s={flow:{jobId:5,steps:2128,planEpoch:1,loads:{},cp:1}};
 const event={channel:'flow',jobId:5,kind:'selected',planEpoch:2,steps:0};
 assert.ok(accept(s,event));assert.equal(s.flow.loads,null);
 assert.equal(accept(s,{...event,kind:'flowSnapshot',steps:2128,planEpoch:1}),false);
 assert.equal(s.flow.steps,0);
});
test('해설에서 10셀 실패와 40셀 성공을 같이 유지한다',()=>{
 const metric={id:'Cl',error:.0038,tolerance:.002,unit:'1',status:'fail'};
 const result={status:'pass',suiteStatus:'fail',finestStatus:'pass',rows:[
 {d:10,metrics:[metric]},{d:40,metrics:[{...metric,error:.0004,status:'pass'}]}],metrics:[metric]};
 const data=validationData(result);
 assert.equal(data.rows[0][0],'10셀 Cl');assert.equal(data.rows[1][0],'40셀 Cl');
 assert.match(data.setup,/전체 실패/);assert.match(data.setup,/최세밀 통과/);
 assert.deepEqual(data.normalized,[190,20]);
 assert.match(ui.describeStudy({reason:'격자 불일치'}),/격자 불일치/);
});
