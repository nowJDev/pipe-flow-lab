// Chrome에서 분리된 두 벽의 다단계 GPU 계산과 하중 환산을 검사한다.
import { BoxGeometry } from 'three';
import { domain } from '../src/simulation/flow/domain.js';
import { planOwnedBlocks } from '../src/simulation/flow/tile-study.js';
import { connect } from '../src/simulation/flow/webgpu.js';
import { multigrid } from '../src/simulation/flow/multigrid.js';
import { resolveConditions } from '../src/simulation/flow/conditions.js';

export async function checkNested() {
  const gpu=await connect();
  const parts=[-.3,.3].map((x,j)=>({id:'box'+j,geometry:new BoxGeometry(.03,.03,.03).translate(x,0,0)}));
  const rows=[];
  try {
    for(const maxD of [256,512]) {
      const grids=planOwnedBlocks(domain(null,270,16),parts,{box0:128,box1:maxD});
      const conditions=resolveConditions({requestLoads:true,areaOverD2:1,momentLengthOverD:1},grids.map(g=>g.D),270);
      const sim=await multigrid(gpu,grids,{conditions,blockMode:'tiles',sparse:true,ramp:0,maxSteps:4});
      try {
        const metrics=await sim.advance(0,4,true,true);
        const loads=sim.takeLoads();
        const walls=sim.levels.filter(l=>l.grid.ownsWalls).map(({grid,rho})=>{
          let count=0,min=Infinity,max=-Infinity;
          for(let k=0;k<grid.size;k++) if(grid.active[k]&&!grid.solid[k]) {
            count++;
            min=Math.min(min,rho[k]);
            max=Math.max(max,rho[k]);
          }
          if(!count||!(min>0&&Number.isFinite(max)&&max>min)) throw Error('소유 영역 밀도 오류');
          return {d:grid.D,count,min,max,links:grid.boundary.q.length};
        });
        if(walls.length!==2||!loads.every(Number.isFinite)||!loads[0]||!Number.isFinite(metrics.residual))
          throw Error('두 레벨 하중 또는 잔차 누락');
        rows.push({maxD,steps:4,metrics,walls,loads,bytes:sim.allocatedBytes});
      } finally { sim.dispose(); }
    }
  } finally {
    for(const p of parts) p.geometry.dispose();
    gpu.device.destroy();
  }
  return rows;
}

// 실제 모델 4조건에서 벽 양쪽의 링크를 온전히 남긴 후류 연구다. 벽 Cp 격자 비교에서 제외한다.
export async function checkWake(steps=4) {
  const {buildParts}=await import('../src/simulation/flow/models.js');
  const gpu=await connect();
  const rows=[];
  try {
    for(const model of ['car','plane']) for(const angle of [45,270]) for(const wakeD of [256,512]) {
      const parts=buildParts(model);
      const ownerD=Object.fromEntries(parts.map(p=>[p.id,128]));
      const grids=planOwnedBlocks(domain(null,angle,16),parts,ownerD,{wakeD});
      const conditions=resolveConditions({requestLoads:true,areaOverD2:1,momentLengthOverD:1},grids.map(g=>g.D),angle);
      const sim=await multigrid(gpu,grids,{conditions,blockMode:'tiles',sparse:true,ramp:0,maxSteps:steps});
      try {
        let metrics;
        for(let i=0;i<steps;i+=4) metrics=await sim.advance(i,Math.min(i+4,steps),i+4>=steps,i+4>=steps);
        const loads=sim.takeLoads(),{grid,rho,velocity}=sim.levels.at(-1);
        let count=0,speed=0;
        for(let k=0;k<grid.size;k++) if(grid.active[k]) {
          if(!(rho[k]>0&&Number.isFinite(rho[k]))) throw Error('후류 밀도 오류');
          speed+=velocity[3*k];
          count++;
        }
        if(count!==4096||!Number.isFinite(speed)||!loads.every(Number.isFinite)||!loads[0]||!Number.isFinite(metrics.residual))
          throw Error('후류 필드 또는 하중 누락');
        const wall=grids.find(g=>g.ownsWalls);
        rows.push({model,angle,wakeD,wallD:wall.D,links:wall.boundary.q.length,count,meanUx:speed/count,
          steps,metrics,dragPerStep:loads[0]/((wakeD/16)*wakeD**2*steps),bytes:sim.allocatedBytes});
      } finally {
        sim.dispose();
        for(const p of parts) p.geometry.dispose();
      }
    }
  } finally { gpu.device.destroy(); }
  return rows;
}

// 부품마다 256셀 정련으로 겹치는 128셀 필수 영역의 전이 폐쇄를 계산한다.
export async function checkOwners() {
  const {buildParts}=await import('../src/simulation/flow/models.js');
  const {tileCandidates}=await import('../src/simulation/flow/block-plan.js');
  const rows=[];
  for(const model of ['car','plane']) for(const angle of [45,270]) {
    const root=domain(null,angle,16),parts=buildParts(model);
    const coarse=parts.map(p=>new Set(tileCandidates(root,[p],128,null,{[p.id]:128}).at(-1).tiles.map(t=>t.key)));
    const edges=parts.map(p=>{
      const parents=tileCandidates(root,[p],256,null,{[p.id]:256}).at(-1).tiles.map(t=>t.parent);
      return coarse.flatMap((set,j)=>parents.some(t=>set.has(t))?[j]:[]);
    });
    const sizes=edges.map((_,i)=>{
      const seen=new Set([i]);
      for(const j of seen) for(const k of edges[j]) seen.add(k);
      return seen.size;
    });
    rows.push({model,angle,parts:parts.length,minClosure:Math.min(...sizes),maxClosure:Math.max(...sizes)});
    for(const part of parts) part.geometry.dispose();
  }
  return rows;
}

export async function checkWall256(steps=4) {
  const {buildParts}=await import('../src/simulation/flow/models.js');
  const gpu=await connect(),rows=[];
  try {
    for(const model of ['car','plane']) for(const angle of [45,270]) {
      const parts=buildParts(model);
      let sim;
      const row={model,angle,wallD:256,maxSteps:2128};
      try {
        const grids=planOwnedBlocks(domain(null,angle,16),parts,Object.fromEntries(parts.map(p=>[p.id,256])));
        const g=grids.at(-1);
        row.hostPlanBytes=grids[0].hostPlanBytes;
        row.links=g.boundary.q.length;
        const conditions=resolveConditions({requestLoads:true,areaOverD2:1,momentLengthOverD:1},grids.map(g=>g.D),angle);
        sim=await multigrid(gpu,grids,{conditions,blockMode:'tiles',sparse:true,ramp:0,maxSteps:2128,reduceFlux:true,schemaVersion:'4.0'});
        row.bytes=sim.allocatedBytes;
        row.hostBytes=sim.performanceStats.hostBytes;
        for(let i=0;i<steps;i+=4) row.metrics=await sim.advance(i,Math.min(i+4,steps),i+4>=steps,i+4>=steps);
        const loads=sim.takeLoads();
        const {rho}=sim.levels.at(-1);
        let min=Infinity,max=-Infinity;
        for(let i=0;i<g.size;i++) if(g.active[i]&&!g.solid[i]) {
          min=Math.min(min,rho[i]);
          max=Math.max(max,rho[i]);
        }
        if(!(min>0&&max>min&&Number.isFinite(max))||!loads.every(Number.isFinite)||!loads[0]||!Number.isFinite(row.metrics.residual))
          throw Error('벽 필드 또는 하중 누락');
        Object.assign(row,{steps,min,max,dragPerStep:loads[0]/(16*256**2*steps)});
      } catch(e) {
        if(!/예산|한도/.test(e.message)) throw e;
        row.reason=e.message;
      } finally {
        sim?.dispose();
        for(const p of parts) p.geometry.dispose();
      }
      rows.push(row);
    }
  } finally { gpu.device.destroy(); }
  return rows;
}
