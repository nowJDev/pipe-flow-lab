// Chrome에서 국소 격자 두 교환 셰이더를 동일 입력으로 교차 측정한다.
import { buildParts,modelGeometry } from '../src/simulation/flow/models.js';
import { buildBoundary,meshIndex } from '../src/simulation/flow/mesh-boundary.js';
import { domain } from '../src/simulation/flow/domain.js';
import { settings } from '../src/simulation/flow/policy.js';
import { planBlocks } from '../src/simulation/flow/blocks.js';
import { multigrid } from '../src/simulation/flow/multigrid.js';
import { connect } from '../src/simulation/flow/webgpu.js';
import { surface,streamlines } from '../src/simulation/flow/sample.js';

const now=()=>performance.now();
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];

export function timingStats(rows,key) {
  const samples=rows.filter(r=>!r.fixed).map(r=>r[key]);
  return Object.fromEntries(Object.keys(samples[0]).map(stage=>{
    const a=samples.map(v=>v[stage]);
    return [stage,{min:Math.min(...a),median:median(a),max:Math.max(...a)}];
  }));
}

// 예열 종료 후 한 스텝만 패스로 나눈다. 이 시간은 채택 판정에서 제외한다.
async function profileStep(gpu,sim,step) {
  const {device}=gpu;
  if(!device.features.has('timestamp-query')) return null;
  const names=['start','middle','restrictCells','firstFlux','lastFlux'];
  const pipelines=gpu.exchanges.get(sim.fluxVariant).pipelines;
  const querySet=device.createQuerySet({type:'timestamp',count:256});
  const usage=GPUBufferUsage;
  const resolve=device.createBuffer({size:2048,usage:usage.QUERY_RESOLVE|usage.COPY_SRC});
  const read=device.createBuffer({size:2048,usage:usage.MAP_READ|usage.COPY_DST});
  try {
    const encoder=device.createCommandEncoder();
    const stages=[];
    let pass;
    sim.encodeStep({
      setPipeline(pipeline) {
        const i=stages.length*2;
        stages.push(names[pipelines.indexOf(pipeline)]??'collision');
        pass=encoder.beginComputePass({timestampWrites:{querySet,beginningOfPassWriteIndex:i,endOfPassWriteIndex:i+1}});
        pass.setPipeline(pipeline);
      },
      setBindGroup(...args){pass.setBindGroup(...args);},
      dispatchWorkgroups(n){pass.dispatchWorkgroups(n);pass.end();},
    },step);
    encoder.resolveQuerySet(querySet,0,stages.length*2,resolve,0);
    encoder.copyBufferToBuffer(resolve,0,read,0,stages.length*16);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const t=new BigUint64Array(read.getMappedRange());
    const ms={};
    stages.forEach((key,i)=>{ms[key]=(ms[key]??0)+Number(t[i*2+1]-t[i*2])/1e6;});
    read.unmap();
    return ms;
  } finally {read.destroy();resolve.destroy();querySet.destroy();}
}

async function run(gpu,id,angle,maxD,fluxVariant,fixed) {
  const start=now();
  const grids=planBlocks(domain(null,angle,16),buildParts(id),maxD);
  buildBoundary(meshIndex(buildParts(id)),grids.at(-1));
  const geo=modelGeometry(id,id==='car'?['mirror','spoiler']:['pylon','fairing']);
  const prepare=now()-start;
  const config={...settings('high'),fluxVariant};
  const sim=await multigrid(gpu,grids,config);
  const time={prepare,setup:now()-start-prepare,solve:0,read:0,display:0};
  try {
    if(sim.fluxVariant!==fluxVariant) throw Error('대체 셰이더가 적용되었습니다.');
    let first, passes=0,field,step=0;
    while(step<(fixed?2128:config.maxSteps)){
      let t=now();
      const r=await sim.advance(step,step+16,step%64===0,false);
      time.solve+=now()-t;
      step+=16;
      if(r){
        passes=step>=1344 && r.residual<=.001 && r.fluxImbalance<=.03?passes+1:0;
        if(passes===3) first??=step;
      }
      const done=fixed?step===2128:Boolean(first);
      if(step===96||step%320===0||done){
        t=now();
        await sim.readField();
        time.read+=now()-t;
        t=now();
        field=surface(sim,geo);
        streamlines(sim);
        time.display+=now()-t;
        time.first??=now()-start;
      }
      if(done) break;
    }
    if(!first) throw Error('미수렴');
    time.total=now()-start;
    const profile=fixed?await profileStep(gpu,sim,step):null;
    return {first,step,time,field,profile,flux:sim.interfaceFluxError,
      levels:sim.levels.map(({grid,velocity,rho})=>({grid,velocity,rho}))};
  } finally {sim.dispose();}
}

function compare(a,b) {
  let cp=0,count=0,u=0,rho=0;
  if(a.first!==b.first||a.step!==b.step) throw Error('수렴 시점 불일치');
  for(let i=0;i<a.field.Cp.length;i++){
    if(a.field.surfaceValid[i]!==b.field.surfaceValid[i]) throw Error('표면 마스크 불일치');
    if(!a.field.surfaceValid[i]) continue;
    count++;
    cp=Math.max(cp,Math.abs(a.field.Cp[i]-b.field.Cp[i]));
  }
  a.levels.forEach((l,j)=>{
    const other=b.levels[j];
    for(let k=0;k<l.grid.size;k++){
      if(l.grid.active[k]!==other.grid.active[k]||l.grid.solid[k]!==other.grid.solid[k]) throw Error('격자 불일치');
      if(!l.grid.active[k]||l.grid.solid[k]) continue;
      rho=Math.max(rho,Math.abs(l.rho[k]-other.rho[k]));
      for(let v=3*k;v<3*k+3;v++) u=Math.max(u,Math.abs(l.velocity[v]-other.velocity[v]));
    }
  });
  if(!count||!(cp<=1e-4&&u<=1e-6&&rho<=1e-6)) throw Error('유동장 불일치');
  return {cp,u,rho,count,first:a.first,flux:[a.flux,b.flux]};
}

export async function compareFlux({modelId,angle,maxD,repeats=5,timestamps=false}) {
  if(!Number.isInteger(repeats)||repeats<1) throw Error('반복 수를 확인하세요.');
  const gpu=await connect({timestamps});
  try {
    const rows=[];
    for(let i=0;i<=repeats;i++){
      const runs={};
      for(const variant of i%2?['specialized','reference']:['reference','specialized'])
        runs[variant]=await run(gpu,modelId,angle,maxD,variant,i===0);
      const {reference:a,specialized:b}=runs;
      rows.push({fixed:i===0,profileMs:[a.profile,b.profile],reference:a.time,specialized:b.time,...compare(a,b)});
    }
    const phases={reference:timingStats(rows,'reference'),specialized:timingStats(rows,'specialized')};
    const reference=phases.reference.total,specialized=phases.specialized.total;
    const saving=1-specialized.median/reference.median;
    return {modelId,angle,maxD,reference,specialized,saving,rows,phases,limits:gpu.limits,
      qualified:repeats>=5&&saving>=(angle===45&&maxD===128?.15:-.05)};
  } finally {gpu.device.destroy();}
}
