// 이동과 급수 중 필수 보정의 계산 순서 및 안전 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {stepPlan,requiredPasses,parallelStage} from '../src/simulation/liquid/gpu/submit.js';

test('특수 용기에서는 이동과 급수를 구분하고 전수 재검사 및 고정 반복에서 기존 명령을 유지한다',()=>{
  const s={specialBatch:true};
  assert.equal(requiredPasses(s,true,false),1);
  assert.equal(requiredPasses(s,true,true),2);
  assert.equal(requiredPasses(s,false,true),0);
  assert.equal(requiredPasses({...s,adaptive:false},true,true),0);
  assert.equal(requiredPasses({},true,false),0);
  assert.deepEqual(parallelStage('warmDensity',513),['parallelWarmDensity',129]);
});

test('필수 보정 구간 뒤에만 종료를 검사하고, 같은 횟수의 모든 밀도·보정·속도 계산을 실행한다',()=>{
  const baseline=stepPlan(true,true,4,true);
  for(const minimum of [1,2]){
    const stages=stepPlan(true,true,4,true,true,minimum);
    assert.equal(stages.filter(s=>s==='decide').length,5-minimum);
    assert.deepEqual(stages.filter(s=>s!=='decide').map(k=>({warmDensity:'density',warmCorrect:'correct'})[k]??k),
      baseline.filter(s=>s!=='decide'));
    assert.equal(stages.filter(s=>s==='warmDensity').length,minimum);
    assert.equal(stages.filter(s=>s==='warmCorrect').length,minimum-1);
  }
});
