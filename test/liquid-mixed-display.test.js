// 혼합 표시의 지원 범위와 입자별 체적·간격 표본을 확인한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {mixedExperiment,mixedSnapshot} from '../src/simulation/liquid/mixed.js';
import {mixedAllowed,validSample} from '../src/simulation/liquid/cup-settings.js';
test('혼합 계산은 검증용 옵션을 켠 물 PBF 두 방향에서만 허용한다',()=>{
  const spec={cups:homes(['glass','honeycomb']),model:'pbf',fluid:'water',mm:2.5,fill:20,capacity:20000,device:'auto'};
  assert.ok(!mixedAllowed(spec,'realtime',null));
  assert.ok(mixedAllowed(spec,'realtime','1'));
  assert.ok(!mixedAllowed(spec,'legacy','1'));
  assert.ok(!mixedAllowed({...spec,fluid:'light'},'realtime','1'));
  const s=mixedExperiment(spec);
  const x=mixedSnapshot(s,new ArrayBuffer(64*s.n));
  assert.ok(validSample(x,true));
  assert.ok(!validSample(x,false));
  assert.ok(!validSample({...x,n:x.n+1},true));
  new Float32Array(x.buffer)[12]=NaN;
  assert.ok(!validSample(x,true));
});
