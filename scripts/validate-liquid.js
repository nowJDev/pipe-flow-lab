// 등록한 모든 특수 용기의 메시와 정지 수지, 선택적으로 부츠의 방향별 유출을 측정한다.
import {coverage,qualify,validateSupply} from '../src/simulation/liquid/qualification.js';
import {names} from '../src/simulation/liquid/vessels.js';
import assert from 'node:assert/strict';
import {catalog,extract,validateMesh,compileVessel} from '../src/simulation/liquid/geometry/compile.js';
import {homes} from '../src/simulation/liquid/controls.js';
import {quality,resolveMode} from '../src/simulation/liquid/backend.js';
import {spacingPlan} from '../src/simulation/liquid/gallery.js';
import {experiment,cpuStep,prepare,cpuAdvance,control} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';
import {bootInputs,runOne} from '../src/simulation/liquid/compare.js';

const report=coverage();
assert.deepEqual(report,{models:28,pairs:784,problems:[]});
console.log(report);
for(const type of Object.keys(names)){
  const s=experiment({...quality(5),cups:homes([type,'beaker']),model:'pbf',fill:100});
  for(let i=0;i<25;i++){cpuStep(s,prepare(s));measure(s);}
  assert.equal(totals(s).residual,0);assert.equal(totals(s).leaks,0);
}
const strict=process.argv.includes('--strict'),modeAt=process.argv.indexOf('--mode');
if(strict&&(!process.argv.includes('--supply')||modeAt<0))throw Error('--strict에는 --supply --mode realtime 또는 precision이 필요합니다.');
if(process.argv.includes('--supply')&&modeAt>=0){
  const mode=process.argv[modeAt+1];
  assert.ok(['realtime','precision'].includes(mode),'계산 모드 확인');
  const config=resolveMode(mode);
  const s=experiment({...config,cups:homes(['glass','beaker']),model:'pbf',fill:0,seed:17,nozzle:-.08,height:.17,rate:50});
  const appliedAtMs=performance.now(),approvals=[];
  control(s,{seq:1,inlet:{pour:true}});
  let invalid;
  try{
    while(Math.round(s.time*1e6)<6000000&&s.pour){
      if(performance.now()-appliedAtMs>120000){invalid='120초 초과';break;}
      cpuAdvance(s,Math.round((6-s.time)*1e6)/1e6);measure(s);
      const {time,step,n,created,initial,drained,block,unsent,remainder,requestedMl,compression}=s;
      if(s.inv.counts.reduce((a,b)=>a+b,0)!==n)throw Error('구역 수지 오류');
      for(let i=0;i<n;i++)if(s.id[i]!==i+1||s.inv.place[i]>3)throw Error('입자 ID 누락 또는 중복');
      approvals.push({jobId:1,approvedAtMs:performance.now(),time,step,n,created,initial,drained,block,unsent,remainder,
        requestedMl,compression,flags:0,leaks:s.inv.leaks});
    }
  }catch(e){invalid=e.message;console.error(e);}
  const trace={...config,jobId:1,approvals,start:{jobId:1,step:0,time:0,appliedAtMs}};
  const real=validateSupply({...trace,kind:'real'}),sim=validateSupply({...trace,kind:'sim',invalid});
  console.log({mode,cpuFirst6s:{time:real.time,ml:real.ml},sim,wallMs:performance.now()-appliedAtMs});
  if(strict&&!sim.pass)process.exitCode=1;
}else if(process.argv.includes('--supply')){
  const mm=4,s=experiment({...quality(mm),cups:homes(['glass','beaker']),model:'pbf',fill:0,seed:17,nozzle:-.08,height:.17,rate:50});
  s.pour=true;
  const start=performance.now();
  let real;
  while(s.time<6-1e-10&&s.pour){
    cpuStep(s,prepare(s,1,6-s.time));measure(s);
    if(performance.now()-start<=6000)real={...qualify({...s,mm}),time:s.time};
  }
  console.log({real,sim:qualify({...s,mm}),time:s.time,remainder:s.remainder,block:s.block,seconds:(performance.now()-start)/1000});
  assert.equal(s.created,4687);
  assert.ok(Math.abs(s.remainder-.032)<1e-7);
  assert.equal(totals(s).residual,0);
}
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
