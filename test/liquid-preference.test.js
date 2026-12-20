// 선택 임시 전환과 명시적 사용자 설정을 구별한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {selectPair} from '../src/simulation/liquid/cup-settings.js';

test('오른쪽만 변경해도 양쪽의 제약이 사라진 뒤 원래 설정을 복원한다',()=>{
  const pref={mode:'realtime',mm:5,fill:0,model:'pbf',device:'auto'};
  const honey=homes(['glass','honeycomb']);
  assert.equal(selectPair(pref,honey).plan.kind,'offer');
  const accepted=selectPair(pref,honey,0,true);
  assert.equal(accepted.temporary,2.5);
  assert.equal(accepted.applied.mode,'legacy');
  assert.equal(accepted.plan.kind,'apply');
  assert.equal(selectPair(pref,homes(['mug','honeycomb']),2.5).temporary,2.5);
  const restored=selectPair(pref,homes(['glass','beaker']),2.5);
  assert.equal(restored.temporary,0);
  assert.equal(restored.applied.mode,'realtime');
  assert.equal(restored.plan.capacity,3000);
  assert.equal(selectPair(pref,homes(['glass','wateringCan']),2.5).plan.kind,'offer');
});
test('정밀 모드와 직접 지정한 CPU, 기존 설정 고정 간격 및 자동 간격을 보존한다',()=>{
  for(const [mode,mm] of [['precision',4],['legacy',5],['legacy',0]]){
    const pref=Object.freeze({mode,mm,fill:0,model:'pbf',device:'cpu'});
    const trial=selectPair(pref,homes(['honeycomb','glass']),0,true);
    assert.equal(trial.temporary,mm?2.5:0);
    const back=selectPair(pref,homes(['glass','beaker']),trial.temporary);
    assert.deepEqual(back.applied,pref);
    assert.equal(back.plan.backend,'cpu');
  }
});
