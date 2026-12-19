// 개발 서버의 Chrome 콘솔에서 부품 유무와 격자 변경에 따른 표면 압력·후류 차이를 측정한다.
import { domain } from '../src/simulation/flow/domain.js';
import { buildParts, modelGeometry } from '../src/simulation/flow/models.js';
import { meshIndex, buildBoundary } from '../src/simulation/flow/mesh-boundary.js';
import { planBlocks, levelsAt } from '../src/simulation/flow/blocks.js';
import { surface, interpolate } from '../src/simulation/flow/sample.js';
import { surfaceStudy, compareSurfaces } from '../src/simulation/flow/surface-study.js';
import { settings } from '../src/simulation/flow/policy.js';
import { connect, gpuLattice } from '../src/simulation/flow/webgpu.js';
import { multigrid } from '../src/simulation/flow/multigrid.js';
import { resolveConditions } from '../src/simulation/flow/conditions.js';
import { loadMonitor } from '../src/simulation/flow/loads.js';
import { U } from '../src/simulation/flow/lbm.js';

function compare(a,b) {
  let count=0, sum=0, absolute=0, max=0;
  for(let i=0;i<Math.min(a.length,b.length);i++){
    if(!Number.isFinite(a[i])||!Number.isFinite(b[i])) continue;
    const d=a[i]-b[i];
    count++;
    sum+=d;
    absolute+=Math.abs(d);
    max=Math.max(max,Math.abs(d));
  }
  if(!count) throw Error('공통 표본 없음');
  return {count,mean:sum/count,mae:absolute/count,max};
}

function downstream(levels,center,dist) {
  const blocks=levels.map(l=>l.grid);
  const {basis}=blocks[0];
  const result=[];
  for(let i=-10;i<=10;i++) for(let j=-10;j<=10;j++) {
    const point=basis.world(dist,i*.01,j*.01).map((v,k)=>v+center[k]);
    const g=levelsAt(blocks,point);
    const local=g.local(...point);
    const value=g.fluid(local) && interpolate(g,levels[blocks.indexOf(g)].velocity,local,3);
    result.push(value ? value[0]/U : NaN);
  }
  return result;
}

async function run(gpu,id,angle,maxD,parts,centers,tick,study) {
  const config=settings('high');
  const grids=planBlocks(domain(null,angle,16),buildParts(id),maxD);
  const b=buildBoundary(meshIndex(buildParts(id,parts)),grids.at(-1));
  const missing=Object.keys(b.hitsById).filter(key=>!b.hitsById[key]);
  if(missing.length || parts.some(p=>!b.counts[p]))
    return {reason:'교점 누락 · '+(missing.length?missing:parts).join(', ')};
  config.conditions=resolveConditions({requestLoads:true,areaOverD2:1,momentLengthOverD:1},grids.map(g=>g.D),angle);
  const monitor=loadMonitor(config);
  const sim=maxD===16 ? await gpuLattice(gpu,grids[0],config) : await multigrid(gpu,grids,config);
  try {
    let passes=0, first,loads;
    for(let n=0;n<2128;n+=16) {
      await tick({depth:maxD,parts,steps:n});
      const inspect=n%64===0;
      const r=await sim.advance(n,n+16,inspect,n+16===2128);
      if(!inspect) continue;
      passes=n+16>=1344 && r.residual<=.001 && r.fluxImbalance<=.03 ? passes+1 : 0;
      loads=monitor.record(n+16,sim.takeLoads(),passes>=3);
      if(passes>=3) first??=n+16;
    }
    const geometry=modelGeometry(id,parts);
    const {Cp,surfaceValid}=surface(sim,geometry);
    const {record,summary}=await surfaceStudy(sim,geometry,{...study,steps:2128,gpu,stable:loads?.state==='stable'});
    return {first,loads,record,pressureGpu:summary.gpu,links:b.counts,cp:Cp.map((v,i)=>surfaceValid[i]?v:NaN),
      wake:centers.flatMap(c=>[.1,.25].map(d=>downstream(sim.levels??[sim],c,d)))};
  } finally { sim.dispose(); }
}

export async function compareParts(id,angle,depths=[16,32,64,128],tick=async()=>{},options={}) {
  const gpu=await connect();
  try {
    const centers=[-1,1].map(side=>id==='car'?[-.125,.078,side*.245]:[-.075,-.043,side*.16]);
    const accessory=options.accessory??(id==='car'?'mirror':'pylon');
    const study={surfaceMode:'offset',distancesOverD:[.75/64,1/64,1.25/64],...options,
      partitionTree:meshIndex(buildParts(id,[accessory]))};
    return await compareDepths(id,angle,depths,(depth,parts)=>run(gpu,id,angle,depth,parts,centers,tick,study),accessory);
  } finally { gpu.device.destroy(); }
}

export async function compareDepths(id,angle,depths,solve,accessory=id==='car'?'mirror':'pylon') {
  const rows=[];
  let previous;
  for(const depth of depths) {
    const a=await solve(depth,[accessory]);
    const b=a.reason?null:await solve(depth,[]);
    if(a.reason||b.reason) {
      rows.push({id,angle,depth,stable:false,reason:a.reason??b.reason});
      previous=null;
      continue;
    }
    const stable=[a,b].every(v=>v.loads.state==='stable');
    if(a.record) a.record={...a.record,stable};
    if(b.record) b.record={...b.record,stable};
    const delta=Object.fromEntries(['Cd','Cl','Cm'].map(k=>[k,a.loads.coefficients[k]-b.loads.coefficients[k]]));
    rows.push({stable,delta,id,angle,depth,first:[a.first,b.first],links:a.links[accessory],
      surface:a.record && compareSurfaces(b.record,a.record,{paired:true}),
      surfaceResolution:a.record && previous && compareSurfaces(previous.record,a.record),
      pressureGpu:a.pressureGpu,
      pressure:compare(a.cp,b.cp),wake:a.wake.map((v,i)=>compare(v,b.wake[i])),
      resolution:previous && compare(a.cp,previous.cp)});
    previous=a;
  }
  return rows;
}
