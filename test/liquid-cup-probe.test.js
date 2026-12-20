// 장치 대조에서 빈 컵과 실제 물을 담은 장면의 비용을 구분한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reusableProbe} from '../src/simulation/liquid/cup-settings.js';
import {probeSeed,probeDecision} from '../src/simulation/liquid/gpu/probe.js';
import {homes} from '../src/simulation/liquid/controls.js';
import {resolveMode} from '../src/simulation/liquid/backend.js';

test('부하용 초기량은 사용자 설정이나 컵 자세에 전파되지 않는다',()=>{
  const seed={cups:homes(['glass','honeycomb']),fill:0,model:'pbf',...resolveMode('legacy',2.5),specialBatch:true};
  const load=probeSeed(seed);
  assert.equal(load.fill,20);
  load.cups[0].x+=1;
  assert.equal(seed.fill,0);
  assert.notEqual(seed.cups[0].x,load.cups[0].x);
  assert.equal(probeSeed({...seed,fill:25}).fill,25);
  assert.equal(probeSeed({...seed,cups:homes(['funnel','glass'])}).fill,0);
});
test('급수·이동 중 비용 우위가 없는 구간과 측정 시간 초과는 자동 GPU 선택에서 제외한다',()=>{
  const r={valid:true,births:1,cpu:300,cost:100,ratio:1.1,p95:20,delta:0,move:{valid:true,cpu:100,cost:95}};
  assert.equal(probeDecision(r).useGpu,false);
  assert.equal(probeDecision({...r,move:{...r.move,cost:80}}).useGpu,true);
  assert.equal(probeDecision({...r,move:null,timeout:true}).useGpu,false);
  assert.equal(probeDecision({...r,move:{...r.move,cost:20,valid:false}}).useGpu,false);
});
test('장치 비교 기록은 빈 장면·부하·회전이 안전할 때만 재사용한다',()=>{
  const r={valid:true,births:10,delta:0,cpu:100,cost:80,p95:25,ratio:1,move:{valid:true,cpu:150,cost:80}};
  assert.equal(reusableProbe(r),true);
  for(const bad of [{valid:false},{delta:2},{timeout:true},{move:{valid:false}},{cost:Infinity},{empty:{valid:false}}]){
    assert.equal(reusableProbe({...r,...bad}),false);
  }
  assert.equal(probeDecision({...r,empty:{valid:false}}).useGpu,false);
});
