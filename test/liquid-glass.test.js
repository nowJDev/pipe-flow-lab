// 28종의 벽과 부속품이 같은 표시 설정을 따르고 원래 재질로 복귀하는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Plane} from 'three';
import {allNames,vessel} from '../src/simulation/liquid/vessels.js';
import {shell,appearance} from '../src/simulation/liquid/view.js';

test('28종의 모든 부품은 유리로 시작하고 단면·불투명 전환 후 복귀한다',()=>{
  const clip=new Plane();
  assert.equal(Object.keys(allNames).length,28);
  for(const type of Object.keys(allNames)){
    const group=shell(vessel(type));
    const parts=group.children.map(o=>o.material);
    const colors=parts.map(m=>m.color.getHex());
    const depthLayer=enabled=>assert.ok(group.children.every(o=>o.layers.isEnabled(0)&&o.layers.isEnabled(1)===enabled),type);
    const check=fn=>assert.ok(parts.length&&parts.every(fn),type);
    appearance(group,'glass',85,true,clip);
    check(m=>m.transparent&&!m.depthWrite&&m.opacity>0&&m.opacity<.15&&m.userData.outline.value===1);
    depthLayer(true);
    const initial=parts.map(m=>m.opacity);
    appearance(group,'glass',50,false,clip);
    check((m,i)=>m.opacity>initial[i]&&m.userData.outline.value===0);
    appearance(group,'glass',100,true,clip);
    depthLayer(false);
    check(m=>m.opacity===0&&m.transparent&&m.userData.outline.value===1);
    for(const key of ['glass','cut','solid']){
      appearance(group,key,0,true,clip);
      depthLayer(false);
      if(key!=='glass')check((m,i)=>m.color.getHex()===colors[i]);
      check(m=>!m.transparent&&m.depthWrite&&m.opacity===1);
      check(m=>key==='cut'?m.clippingPlanes[0]===clip:!m.clippingPlanes);
    }
    appearance(group,'glass',85,true,clip);
    check((m,i)=>m.opacity===initial[i]&&m.transparent&&!m.depthWrite&&!m.clippingPlanes);
    depthLayer(true);
    assert.equal(group.children.length,parts.length);
  }
});
