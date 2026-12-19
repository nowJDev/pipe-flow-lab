// 등록한 모든 특수 용기의 메시와 정지 수지, 선택적으로 부츠의 방향별 유출을 측정한다.
import assert from 'node:assert/strict';
import {catalog,extract,validateMesh,compileVessel} from '../src/simulation/liquid/geometry/compile.js';
import {homes} from '../src/simulation/liquid/controls.js';
import {quality} from '../src/simulation/liquid/backend.js';
import {spacingPlan} from '../src/simulation/liquid/gallery.js';
import {experiment,cpuStep,prepare} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';
import {bootInputs,runOne} from '../src/simulation/liquid/compare.js';

for(const [id,spec] of Object.entries(catalog)){
  const cups=homes([id,'beaker']),{mm,ok}=spacingPlan(cups,0);
  assert.ok(ok,id);
  const shape=compileVessel(spec);
  assert.ok(shape.volumeMl>0,id);
  validateMesh(extract(spec));
  const s=experiment({...quality(mm),cups,fill:100,model:'pbf'});
  for(let i=0;i<25;i++){
    cpuStep(s,prepare(s));
    measure(s);
  }
  const t=totals(s);
  assert.equal(t.residual,0,id);
  assert.equal(t.leaks,0,id);
  if(id==='funnel')assert.equal(s.n,0);
  else assert.ok(Math.abs(t.a-100)<=s.unit,id);
  console.log(id,mm+' mm',s.n+'개',t.a.toFixed(3)+' mL',s.time.toFixed(4)+' s');
}
if(process.argv.includes('--boot')){
  for(const input of bootInputs()){
    const {points,...stats}=runOne(input,6);
    assert.equal(stats.error,0);
    assert.equal(stats.leaks,0);
    console.log(stats,points.at(-1));
  }
}
