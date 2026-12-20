// 해석식과 두 정밀도의 노출 표면에서 벌집 창과 격벽 거리를 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {vessel} from '../src/simulation/liquid/vessels.js';
import {model} from '../src/simulation/liquid/geometry/compile.js';
import {wallDistance} from '../src/simulation/liquid/boundaries.js';
import {fieldSpec} from '../src/simulation/liquid/gpu/field-cache.js';
import {passage} from '../src/simulation/liquid/geometry/connectivity.js';

test('노출 표면 거리장의 키는 계산 방식 및 메시 간격을 구분하고 자세는 무시한다',()=>{
  const cup=vessel('honeycomb');
  const key=c=>fieldSpec(c,.0025).key;
  assert.equal(new Set([key(cup),key({...cup,meshStepMm:1}),key({...cup,meshStepMm:.5})]).size,3);
  assert.equal(key({...cup,meshStepMm:1,x:.2,a:1}),key({...cup,meshStepMm:1}));
  assert.throws(()=>wallDistance({...cup,meshStepMm:.01},0,0,0),/메시/);
});

test('벌집의 1 mm와 0.5 mm 메시 모두 양방향 통로를 열고 막힌 격벽은 보존한다',()=>{
  const spec=model('honeycomb');
  for(const meshStepMm of [1,.5]){
    const cup={...vessel('honeycomb'),meshStepMm};
    const mm=(x,y,z)=>wallDistance(cup,x*.001,y*.001,z*.001)*1000;
    for(const p of spec.ports.filter(p=>p.to!=='outside')){
      assert.ok(passage(spec,p,2.5,mm).open);
      const [u,,v]=p.normal;
      assert.ok(mm(15*u,32,15*v)<0);
      assert.ok(Math.abs(mm(15*u,16,15*v)-6)<meshStepMm);
      // 이음부에서 소속 육각기둥이나 연결 상자 자체의 경계 대신 실제 벽까지의 거리다.
      assert.ok(mm(9*u,16,9*v)>6);
    }
  }
});
