// 액체 유동 asymmetric 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {model} from '../src/simulation/liquid/geometry/compile.js';
import {vessel,capacity} from '../src/simulation/liquid/vessels.js';
import {experiment,cpuStep,prepare} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';
import {bootLimit} from '../src/simulation/liquid/geometry/regions.js';
test('직각 부츠 60도 기준과 실제 둥근 앞코 속 물',()=>{
 const limits=[194.57,193.78,115.47];
 for(const [i,ml] of limits.entries())assert.ok(Math.abs(bootLimit(i)-ml)<.01);
 for(const type of ['boot','horn','banana','heart','star']){
  assert.ok(model(type));
  assert.ok(capacity(vessel(type))>50);
  const s=experiment({d:.005,capacity:2000,fill:45,cups:[vessel(type)]});
  assert.ok(s.n>50);
  for(let i=0;i<6;i++){cpuStep(s,prepare(s));measure(s);}
  assert.equal(totals(s).error,0);assert.equal(totals(s).leaks,0,type);
  if(type==='boot')assert.ok(s.x.slice(0,s.n).some(x=>x>.04));
 }
});
