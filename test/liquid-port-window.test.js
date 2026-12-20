// 멀리 있는 상대 컵의 단면 계산을 줄여도 출구 횡단을 놓치지 않는지 확인한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observe} from '../src/simulation/liquid/ports.js';
import {catalog} from '../src/simulation/liquid/geometry/compile.js';

test('같은 외부 반공간에 머문 입자는 직전 위치와 시각만 갱신한다',()=>{
  const inv={tracks:[new Map()],flux:{}};
  let calls=0;
  const cup={...catalog.honeycomb,region(...point){calls++;return catalog.honeycomb.region(...point);}};
  observe(inv,0,1,cup,[0,160,0],.0025,0,1);
  observe(inv,0,1,cup,[0,124,0],.0025,1,1);
  assert.equal(calls,0);
  assert.equal(inv.tracks[0].get(1).time,1);
  const x=observe(inv,0,1,cup,[0,60,0],.0025,2,1);
  assert.equal(x.zone,'main');
  assert.equal(inv.flux['A.rim'].negative,1);
  assert.ok(inv.flux['A.rim'].first>1);
  observe(inv,0,1,cup,[0,64.01,0],.0025,3,1);
  assert.equal(observe(inv,0,1,cup,[0,200,0],.0025,4,1).exited,true);
});
test('전 용기에서 외부 선분 최적화와 전수 판정의 소속 및 사건이 일치한다',()=>{
  for(const spec of Object.values(catalog)){
    const a={tracks:[new Map()],flux:{}},b={tracks:[new Map()],flux:{}};
    const reference={...spec,bounds:null};
    for(let i=0;i<300;i++){
      const q=[Math.cos(i*.013)*180,55+120*Math.sin(i*.045),18*Math.cos(i*.2)];
      const read=(inv,c)=>observe(inv,0,1,c,q,.0025,i/100,.015625);
      assert.deepEqual(read(a,spec),read(b,reference),spec.name);
    }
    assert.deepEqual(a.flux,b.flux,spec.name);
  }
});
