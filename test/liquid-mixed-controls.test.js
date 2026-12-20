// 혼합 간격에서도 공중 급수 대기와 조작 직후 이동 대기를 구별한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {mixedExperiment,mixedControl,mixedAdvance,mixedSnapshot} from '../src/simulation/liquid/mixed.js';

const setup=()=>mixedExperiment({cups:homes(['glass','honeycomb']),fill:0,capacity:2000,model:'pbf'});
const sample=s=>mixedSnapshot(s,new ArrayBuffer(64*s.n));

test('혼합 간격의 첫 물방울이 도착하기 전까지 출발 용기별 안내만 표시한다',()=>{
  for(const id of [0,1]){
    const s=setup();
    mixedControl(s,{seq:1,inlet:{...inletFor(s.cups[id]),rate:50,pour:true}});
    while(!s.n&&s.time<.1)mixedAdvance(s);
    assert.ok(s.inv.counts[0]>0);
    mixedControl(s,{seq:2,id,action:'transfer',requireContent:true});
    const before=sample(s);
    assert.equal(before.block,(id?'B':'A')+' 용기가 비어 있습니다.');
    assert.ok(!before.supply.block&&before.pour&&before.active==null);
    while(!s.inv.counts[id+1]&&s.time<.4)mixedAdvance(s);
    assert.ok(s.inv.counts[id+1]>0);
    assert.equal(sample(s).block,'');
    s.block='입자 한도 도달';
    assert.equal(sample(s).block,s.block);
  }
});

test('물리 스텝 전에도 혼합 용기의 새 이동 목표를 기다린다',()=>{
  const s=setup();
  mixedControl(s,{seq:1,id:0,pose:{...s.cups[0],z:.02}});
  assert.deepEqual(sample(s).moving,[true,false]);
  while(s.time<.1)mixedAdvance(s);
  assert.deepEqual(sample(s).moving,[false,false]);
  assert.equal(s.cups[0].z,.02);
});
