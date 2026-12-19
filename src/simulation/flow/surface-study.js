// 동일 시각·면·거리의 표본만 대응시키고 면적 가중 압력 통계를 반환한다.
import { U } from './lbm.js';
import { interpolate } from './sample.js';
import { surfaceSamples, projectSurface } from './surface-samples.js';
import { wallStencil } from './wall-pressure.js';
import { gpuPressure } from './wall-pressure-gpu.js';

const counter=()=>({count:0,valid:0,validAreaD2:0,areaD2:0,commonAreaD2:0,commonExposedAreaD2:0,
  commonCount:0,invalidByReason:{},orderCounts:{},diffs:[]});

function finish(stats) {
  const {diffs,commonAreaD2:area,areaD2,validAreaD2}=stats;
  delete stats.diffs;
  stats.validCoverage=areaD2?validAreaD2/areaD2:0;
  stats.fallbackRate=stats.valid?(stats.orderCounts[1]??0)/stats.valid:null;
  stats.coverage=areaD2?area/areaD2:0;
  stats.mae=stats.bias=stats.p95=null;
  if(!area) return;
  let sum=0, absolute=0, cumulative=0;
  for(const [delta,w] of diffs.sort((a,b)=>Math.abs(a[0])-Math.abs(b[0]))) {
    sum+=delta*w;
    absolute+=Math.abs(delta)*w;
    cumulative+=w;
    if(cumulative>=.95*area) stats.p95??=Math.abs(delta);
  }
  stats.mae=absolute/area;
  stats.bias=sum/area;
}

function matching(a,b) {
  return b && a.side===b.side && a.partId===b.partId && a.areaD2===b.areaD2 &&
    a.pointD.every((v,k)=>v===b.pointD[k] && a.normal[k]===b.normal[k]);
}

export function compareSurfaces(previous,record,{paired=false}={}) {
  const {samples,rows,mode,sampleVersion,steps}=record;
  const aligned=previous && previous.mode===mode && previous.steps===steps &&
    previous.angle===record.angle && previous.sampleVersion===sampleVersion;
  const index=new Map(aligned ? previous.samples.map((p,i)=>[p.id,i]):[]);
  const ids=samples.map(p=>{
    const i=index.get(p.id);
    return i!==undefined && matching(p,previous.samples[i]) ? i : -1;
  });
  const prior=rows.map(r=>aligned && previous.rows.find(p=>p.distanceOverD===r.distanceOverD));
  const strict=ids.map((j,i)=>j>=0 && rows.every((r,k)=>r.valid[i] && prior[k]?.valid[j]));
  function measure(row,k,fixed) {
    const stats=counter(), byPart={};
    for(const [id,part] of Object.entries(record.byPart)) byPart[id]={...part,...counter()};
    const before=prior[k];
    for(let i=0;i<samples.length;i++) {
      const {partId,areaD2:w}=samples[i], j=ids[i];
      for(const s of [stats,byPart[partId]]) {
        s.areaD2+=w;
        s.count++;
        if(j>=0) s.commonExposedAreaD2+=w;
        if(!row.valid[i]) {
          const why=row.reasons[i];
          s.invalidByReason[why]=(s.invalidByReason[why]??0)+1;
          continue;
        }
        s.valid++;
        s.validAreaD2+=w;
        if(row.order) {
          const order=row.order[i];
          s.orderCounts[order]=(s.orderCounts[order]??0)+1;
        }
        if(j<0 || !before?.valid[j] || (fixed && !strict[i])) continue;
        s.commonAreaD2+=w;
        s.commonCount++;
        s.diffs.push([row.values[i]-before.values[j],w]);
      }
    }
    finish(stats);
    for(const s of Object.values(byPart)) finish(s);
    if(paired) {
      stats.currentOnlyAreaD2=stats.areaD2-stats.commonExposedAreaD2;
      stats.previousOnlyAreaD2=previous.samples.reduce((sum,p)=>sum+p.areaD2,0)-stats.commonExposedAreaD2;
      for(const s of [stats,...Object.values(byPart)]) {
        s.coverage=s.commonExposedAreaD2?s.commonAreaD2/s.commonExposedAreaD2:0;
      }
    }
    const required=Object.keys(byPart).filter(id=>(!paired || previous.byPart[id]) && byPart[id].coverage<.9);
    let reason=null;
    if(!previous) reason='비교할 이전 격자 없음';
    else if(!aligned) reason='표본 버전·방법·시각·풍향 불일치';
    else if(!paired && previous.d>=record.d) reason='더 미세한 격자 비교 필요';
    else if(!paired && previous.samples.length!==samples.length) reason='표면 표본 계획 불일치';
    else if(!before) reason='공통 거리 없음';
    else if(!stats.commonCount) reason='공통 유효 표본 없음';
    else if(required.length) reason='부품 공통 면적 90% 미달 · '+required.join(', ');
    else if(stats.coverage<.95) reason='전체 공통 면적 95% 미달';
    const status=reason?'incomparable':mode==='offset'||paired?'diagnostic':stats.mae<=.01?'pass':'fail';
    return {...stats,byPart,distanceOverD:row.distanceOverD,reason,status};
  }
  const perDistance=rows.map((row,i)=>{
    const result=measure(row,i,false);
    if(rows.length>1) result.strict=measure(row,i,true);
    return result;
  });
  return {sampleVersion,steps,mode,fromD:previous?.d,toD:record.d,...perDistance[0],perDistance};
}

export function owner(levels,point) {
  for(let i=levels.length-1;i>=0;i--) {
    const g=levels[i].grid, cell=g.local(...point).map(Math.round);
    if(!g.inside(...cell)) continue;
    const k=g.index(...cell);
    if(!g.hidden?.[k] && (!g.active || g.active[k])) return i;
  }
  return -1;
}

function offset(levels,tree,p,r,row,i) {
  const q=p.pointD.map((v,k)=>v+r*p.normal[k]);
  const level=row.owner[i]=owner(levels,q);
  if(level<0) return 'outside';
  const {grid,rho}=levels[level];
  if(grid.boundary?.hitsById?.[p.partId]===0) return 'no-wall';
  if(tree?.blocked(p.pointD,q)) return 'blocked';
  const value=interpolate(grid,rho,grid.local(...q),1);
  if(!value || !Number.isFinite(value[0])) return 'stencil';
  row.values[i]=2*(value[0]-1)/(3*U**2);
  row.valid[i]=1;
}

// 벽 링크는 최세밀 격자에만 있다. 블록 경계에서 누락된 벽을 상위 격자로 채우지 않는다.
async function reconstruct(sim,levels,samples,row,{gpu,checkpoint}) {
  const level=levels.at(-1), {rho}=level;
  const budget=768*2**20-(sim.allocatedBytes??0);
  const n=samples.length, output=new Float32Array(n);
  const info={used:false,maxCpError:null,allocatedBytes:0,reason:null};
  if(!gpu?.device || !level.field) info.reason='GPU 밀도장 없음';
  row.order=new Uint8Array(n);
  for(let start=0;start<n;start+=1024) {
    if(checkpoint) await checkpoint();
    const end=Math.min(start+1024,n);
    const offsets=new Uint32Array(end-start+1), cells=[], weights=[];
    for(let i=start;i<end;i++) {
      offsets[i-start]=cells.length;
      const p=samples[i];
      row.owner[i]=levels.length-1;
      const st=wallStencil(level,p);
      if(!st) {
        row.reasons[i]=level.grid.boundary?.hitsById?.[p.partId]===0?'no-wall':'rank';
        continue;
      }
      let sum=0;
      for(let k=0;k<st.indices.length;k++) sum+=(rho[st.indices[k]]-1)*st.weights[k];
      if(!Number.isFinite(sum)) {row.reasons[i]='nonfinite'; continue;}
      row.values[i]=2*sum/(3*U**2);
      row.valid[i]=1;
      row.order[i]=st.order;
      if(!info.reason) {
        cells.push(...st.addresses);
        weights.push(...st.weights);
      }
    }
    if(!cells.length) continue;
    offsets[end-start]=cells.length;
    try {
      const batch={offsets,cells:Uint32Array.from(cells),weights:Float32Array.from(weights)};
      const {values,allocatedBytes}=await gpuPressure(gpu,level,batch,budget);
      info.allocatedBytes=Math.max(info.allocatedBytes,allocatedBytes);
      output.set(values,start);
      for(let i=start;i<end;i++) if(row.valid[i]) {
        const error=Math.abs(output[i]-row.values[i]);
        if(!Number.isFinite(error)) throw Error('GPU 벽면 압력 수치 오류');
        info.maxCpError=Math.max(info.maxCpError??0,error);
      }
    } catch(error) { info.reason=error.message; }
  }
  if(!info.reason) {
    if(info.maxCpError===null) info.reason='유효 벽면 표본 없음';
    else if(info.maxCpError>1e-4) info.reason='GPU 압력 대조 오차 초과';
    else { row.values=output; info.used=true; }
  }
  return info;
}

export async function surfaceStudy(sim,geometry,options={}) {
  const {surfaceMode:mode,distancesOverD,steps,previous,checkpoint}=options;
  const levels=sim.levels??[sim], tree=levels.at(-1).grid.boundary?.tree;
  if(mode!=='wall' && (mode!=='offset' || !Array.isArray(distancesOverD) || !distancesOverD.length ||
    distancesOverD.some(r=>!(r>0 && Number.isFinite(r))))) throw RangeError('표면 거리 설정 오류');
  const plan=surfaceSamples(geometry,tree,options.partitionTree), {samples}=plan, n=samples.length;
  const rows=(mode==='wall'?[0]:distancesOverD).map(distanceOverD=>({distanceOverD,values:new Float64Array(n),
    valid:new Uint8Array(n),owner:new Int16Array(n).fill(-1),reasons:new Array(n)}));
  let gpu;
  if(mode==='wall') gpu=await reconstruct(sim,levels,samples,rows[0],options);
  else for(let i=0;i<n;i++) {
    if(checkpoint && i%1024===0) await checkpoint();
    for(const row of rows) row.reasons[i]=offset(levels,tree,samples[i],row.distanceOverD,row,i);
  }
  const {D:d,angle}=levels.at(-1).grid;
  const record={...plan,rows,steps,mode,d,angle};
  const summary=compareSurfaces(previous,record);
  if(gpu) summary.gpu=gpu;
  return {record,summary,...projectSurface(geometry,samples,rows[0].values,rows[0].valid)};
}
