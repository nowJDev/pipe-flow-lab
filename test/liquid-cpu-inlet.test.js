// 정수 시간 눈금에서 급수량과 미공급량, 배수 뒤의 생성 번호를 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,control} from '../src/simulation/liquid/engine.js';
import {emit} from '../src/simulation/liquid/emitter.js';

function empty(d,capacity){
  const s=experiment({d,capacity,cups:[],model:'pbf',mode:d===.004?'precision':'realtime',nozzle:0,height:.17,rate:50});
  control(s,{seq:1,inlet:{pour:true}});
  return s;
}
test('급수 경계, 미공급 정수 입자와 남은 pL, 배수 후 ID',()=>{
  const s=empty(.005,1);
  emit(s,.002499);assert.equal(s.n,0);
  emit(s,.000001);assert.equal(s.n,1);assert.equal(s.remainder,0);
  control(s,{seq:2,inlet:{rate:100}});
  emit(s,.004166);assert.equal(s.unsent,.375);assert.equal(s.remainder,.0416);
  assert.equal(s.requestedMl,.5416);assert.equal(s.pour,false);
  s.inv.place[0]=3;
  control(s,{seq:3,drain:true,inlet:{pour:true}});
  emit(s,.000834);assert.equal(s.remainder,0);assert.equal(s.id[0],2);
});
test('모의 6초 누적 체적은 µs 분할과 관계없이 일정하다',()=>{
  for(const d of [.004,.005]){
    const s=empty(d,5000);
    for(let left=6000000;left>0;){
      const us=Math.min(left,997);emit(s,us/1e6);left-=us;
      // 노즐을 비워 누적량만 검사한다.
      s.n=0;
    }
    assert.equal(s.requestedMl,300);
    assert.equal(s.created,d===.004?4687:2400);
    assert.equal(s.remainder,d===.004?.032:0);
  }
});
