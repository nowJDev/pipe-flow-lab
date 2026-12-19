// 물리 조건 초안을 변경할 때 구체의 기준 면적과 모멘트 표시를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { engineering } from '../src/engineering.js';
import { resolveConditions } from '../src/simulation/flow/conditions.js';

test('지름 편집 시 자동 기준량만 동기화하고 작은 SI 모멘트를 유지한다',t=>{
  const fields={};
  const get=id=>fields[id]??={id,value:'',dataset:{}};
  globalThis.document={getElementById:get};
  t.after(()=>{delete globalThis.document;});
  for(const [id,v] of Object.entries({lengthM:.01,'wind-speed':.02,densityKgM3:1.2,temperatureC:20})) get(id).value=v;
  const panel=engineering(()=>{});
  panel.reset('sphere');
  function edit(id,v) {
    get(id).value=v;
    get('conditions').oninput({target:get(id)});
  }
  edit('mode','physical');
  edit('lengthM',.02);
  get('apply-conditions').onclick();
  const c=resolveConditions(panel.input);
  assert.equal(c.reference.areaOverD2,Math.PI/4);
  assert.equal(c.reference.momentLengthOverD,1);
  panel.selected(c);
  panel.render({steps:20,loads:{state:'stable',coefficients:{Cd:1},dimensional:{
    dragN:1,liftN:0,sideN:0,momentNm:[0,0,1e-16],CdA:1,dragPowerW:1}}});
  assert.match(get('load-values').textContent,/1e-16/);
  edit('areaM2',.03);
  edit('lengthM',.021);
  assert.equal(get('areaM2').value,.03);
  assert.equal(+get('momentLengthM').value,.021);
});
