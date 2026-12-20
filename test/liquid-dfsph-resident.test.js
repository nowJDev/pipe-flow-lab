// 정지 원통 상주 DFSPH에서 이동 벽, 고립 입자와 발산 잔류를 구별한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {particles,add} from '../src/simulation/liquid/particles.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
import {eligible,assess,createResidentDF} from '../src/simulation/liquid/gpu/dfsph-resident.js';

test('발산 잔차, 분모 퇴화, 수치 오류, 용량 초과는 승인하지 않는다',()=>{
  const stats={count:4,mean:0,max:0,valid:8};
  assert.equal(assess(stats,stats,8,50).accepted,true);
  for(const bad of [{mean:.00011},{mean:NaN},{count:51},{valid:0},{max:Infinity}]){
    assert.equal(assess(stats,{...stats,...bad},8,50).accepted,false);
  }
  assert.equal(assess(stats,stats,8,50,1).accepted,false);
});

test('정지 유리컵 내부와 이동 중인 용기, 단독 입자를 구분한다',async()=>{
  const s={...particles(200,.005),cups:[vessel('glass'),vessel('glass',.16)]};
  add(s,0,.03,0);
  assert.ok(eligible(s));
  add(s,.005,.03,0);
  assert.equal(eligible(s),null);
  for(const edit of [{pour:true},{action:{}},{sigma:.072},{volumeMap:true},{recordPressure:true}])
    assert.ok(eligible({...s,...edit}));
  s.cups[0].a=.2;
  assert.ok(eligible(s));
  s.cups[0].a=0;s.x[1]=.08;
  assert.ok(eligible(s));
  assert.equal(await createResidentDF(null),undefined);
});
