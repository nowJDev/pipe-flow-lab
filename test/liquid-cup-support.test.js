// 방향별 특수 용기 지원과 간격·재고·장치 제한을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pairs,scenario} from '../scripts/cup-speed.mjs';
import {homes} from '../src/simulation/liquid/controls.js';
import {spacingPlan} from '../src/simulation/liquid/gallery.js';
import {cupRoute,supportsSpecialBatch,kernelOptions} from '../src/simulation/liquid/cup-support.js';

test('벌집 기본 급수는 측정된 입자별 GPU 경로를 유지하고 비교 시에만 행 분배를 바꾼다',()=>{
  const s=spec('glass/honeycomb');
  assert.deepEqual(kernelOptions(s),{specialBatch:true,parallelPBF:false,partialRows:false});
  assert.equal(kernelOptions({...s,parallelPBF:true}).parallelPBF,true);
  assert.equal(kernelOptions({...s,partialRows:true}).partialRows,true);
  assert.equal(kernelOptions({...s,parallelPBF:true,partialRows:true}).parallelPBF,false);
  assert.equal(kernelOptions({...spec('glass/beaker'),mode:'precision'}).parallelPBF,true);
});
function spec(pair){
  const cups=homes(pair.split('/'));
  return {cups,mm:spacingPlan(cups,0).mm,model:'pbf',fluid:'water',mode:'legacy',device:'auto',fill:0};
}
test('28종 양방향에서 물리적 거절과 장치·간격 제한은 별도로 보존한다',()=>{
  const ids=new Set();
  for(const pair of pairs){
    const s=spec(pair),r=cupRoute(s);
    ids.add(r.key);
    assert.equal(r.motion,scenario(pair),pair);
    assert.equal(r.mm,s.mm);
    assert.ok(r.cells>=4&&r.reason);
    assert.equal(supportsSpecialBatch({...s,device:'cpu'}),false);
    assert.equal(supportsSpecialBatch({...s,model:'dfsph'}),false);
    assert.equal(supportsSpecialBatch({...s,fluid:'oil'}),false);
    assert.equal(supportsSpecialBatch({...s,specialBatch:false}),false);
  }
  assert.equal(ids.size,784);
});
test('정상 통로, 부족한 폭, 고정 장치, 예산과 실험 경로를 구분한다',()=>{
  for(const pair of ['glass/honeycomb','honeycomb/glass']){
    const s=spec(pair);
    assert.equal(supportsSpecialBatch(s),true);
    assert.equal(cupRoute(s).cells,4.8);
    assert.equal(cupRoute({...s,mm:4}).supported,false);
    assert.equal(cupRoute({...s,fill:20}).required,20480);
    assert.equal(cupRoute({...s,fill:20}).fitsSupply,false);
    assert.equal(cupRoute(s,{maxBufferSize:1024}).route,'cpu');
    assert.equal(cupRoute({...s,device:'resident'},{maxBufferSize:1024}).route,'unsupported');
  }
  const thin=spec('glass/wateringCan');
  assert.equal(cupRoute(thin).required,37500);
  assert.equal(supportsSpecialBatch(thin),false);
  assert.equal(supportsSpecialBatch({...thin,full:true}),true);
  assert.equal(supportsSpecialBatch({...spec('funnel/glass'),full:true}),false);
  assert.equal(supportsSpecialBatch({...spec('glass/hourglass'),full:true}),false);
  assert.notEqual(cupRoute(thin).key,cupRoute({...thin,fill:10}).key);
});
