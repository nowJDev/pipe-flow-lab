// 동일 시각·면·거리의 표본만 대응시키고 면적 가중 압력 통계를 반환한다.
import { sampleOwners } from './coupling.js';
import { U } from './lbm.js';
import { interpolate } from './sample.js';
import { localFallback } from './mesh-boundary.js';
import { estimateCurvature, surfaceSamples, projectSurface } from './surface-samples.js';
import { wallStencil, planSupport } from './wall-pressure.js';
import { gpuQR } from './wall-qr.js';
import { pressureSession } from './wall-pressure-gpu.js';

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

function indexSamples(samples) {
  const index=new Map(samples.map((p,i)=>[p.id,i]));
  if(index.size!==samples.length) throw Error('중복 표면 표본 ID');
  return index;
}

function observation(record,i) {
  const row=record.rows[0],valid=!!row.valid[i];
  const value=k=>Number.isFinite(row[k]?.[i])?row[k][i]:null;
  return {d:row.localD?.[i]??record.d,valid,cp:valid?row.values[i]:null,reason:row.reasons[i]??null,
    order:value('order'),gain:value('gain'),condition:value('condition'),fallbackRate:value('fallbackRate'),
    residual:value('residual'),radiusOverD:value('radiusOverD')};
}

export function pairWallSamples(previous,record) {
  const index=indexSamples(previous?.samples??[]);
  return record.samples.map((p,i)=>{
    const {partId,id,side,areaD2}=p,j=index.get(id);
    const coarse=j!==undefined&&matching(p,previous.samples[j])?observation(previous,j):null;
    const fine=observation(record,i);
    const deltaCp=coarse?.valid&&fine.valid?fine.cp-coarse.cp:null;
    return {partId,id,side,areaD2,pointD:p.pointD,indices:p.indices,barycentric:p.barycentric,coarse,fine,deltaCp};
  });
}

export function compareSurfaces(previous,record,{paired=false}={}) {
  const {samples,rows,mode,sampleVersion,steps}=record;
  const generationOK=paired||previous?.planEpoch==null&&record.planEpoch==null||
    Number.isInteger(previous?.planEpoch)&&Number.isInteger(record.planEpoch)&&previous.planEpoch<record.planEpoch;
  const aligned=previous && generationOK && previous.mode===mode && previous.steps===steps &&
    previous.angle===record.angle && previous.sampleVersion===sampleVersion;
  indexSamples(samples);
  const index=indexSamples(aligned?previous.samples:[]);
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
    let coarsened=false;
    const ownership={sameAreaD2:0,refinedAreaD2:0,reducedAreaD2:0};
    for(let i=0;i<samples.length;i++) {
      const {partId,areaD2:w}=samples[i], j=ids[i];
      if(j>=0&&row.localD&&before?.localD) {
        const delta=row.localD[i]-before.localD[j];
        ownership[delta>0?'refinedAreaD2':delta<0?'reducedAreaD2':'sameAreaD2']+=w;
        if(delta<0)coarsened=true;
      }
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
    for(const s of Object.values(byPart)) {
      finish(s);
      s.contribution=stats.mae>0?s.commonAreaD2*s.mae/(stats.commonAreaD2*stats.mae):null;
    }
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
    else if(record.stable===false||previous.stable===false) reason='동일 시각 하중 미확정';
    else if(!generationOK) reason='격자 세대 역전 또는 누락';
    else if(coarsened&&!paired) reason='기존 벽 소유 해상도 감소';
    else if(!aligned) reason='표본 버전·방법·시각·풍향 불일치';
    else if(!paired && previous.d>=record.d) reason='더 미세한 격자 비교 필요';
    else if(!paired && (previous.samples.length!==samples.length||ids.some(i=>i<0))) reason='표면 표본 계획 불일치';
    else if(!before) reason='공통 거리 없음';
    else if(!stats.commonCount) reason='공통 유효 표본 없음';
    else if(required.length) reason='부품 공통 면적 90% 미달 · '+required.join(', ');
    else if(stats.coverage<.95) reason='전체 공통 면적 95% 미달';
    const status=reason?'incomparable':mode==='offset'||paired?'diagnostic':stats.mae<=.01?'pass':'fail';
    return {...stats,byPart,ownership,distanceOverD:row.distanceOverD,reason,status};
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

// 격자 인스턴스가 수명을 소유한다. 주소·경계·표본 버전이 바뀌면 재사용하지 않는다.
const caches=new WeakMap();
export function prepareWeights(level,samples,study,epoch,geometry,version,device){
  const {grid}=level;
  const key=JSON.stringify([epoch,version,grid.D,grid.angle,grid.offset,grid.shiftD,grid.planEpoch,
    level.packed?.addressVersion,grid.solver?.storage,study.support,study.radiusOverD,study.tangentOverD,study.normalized,
    study.frame,study.expand,study.regularization,study.wallBackend,study.audit]);
  const old=caches.get(level);
  if(old?.key===key&&old.device===device&&old.geometry===geometry&&old.boundary===grid.boundary&&old.map===level.packed?.map){
    for(const p of samples){
      const st=old.rows.get(p.id);
      if(!st)continue;
      if(st.signature===signature(p)&&st.indices.every((k,i)=>!grid.solid[k]&&!grid.hidden?.[k]&&(!grid.active||grid.active[k])&&
          (old.map?.[k]??k)===st.addresses[i]))continue;
      old.rows.delete(p.id);
      old.bytes-=st.bytes;
    }
    return old;
  }
  level.wallResources?.cache?.clear();
  const cache={key,device,geometry,map:level.packed?.map,boundary:grid.boundary,rows:new Map(),bytes:0};
  caches.set(level,cache);
  return cache;
}

const signature=p=>JSON.stringify([p.partId,p.side,p.pointD,p.normal,p.curvature]);

export function sameStencil(a,b){
  if(!a||!b) return !a&&!b;
  return a.order===b.order&&['indices','addresses'].every(key=>
    a[key].length===b[key].length&&a[key].every((v,i)=>v===b[key][i]));
}

export function reductionInput(previous,samples,row,values){
  const index=indexSamples(previous.samples),before=previous.rows[0];
  const data=new Float32Array(samples.length*2);
  samples.forEach((p,i)=>{
    const j=index.get(p.id);
    if(row.valid[i]&&j!==undefined&&before.valid[j]&&matching(p,previous.samples[j])){
      data[2*i]=p.areaD2;
      data[2*i+1]=values[i]-before.values[j];
    }
  });
  return data;
}

async function reconstruct(sim,levels,samples,row,options,geometry,version) {
  const {gpu,checkpoint,study={}}=options;
  const n=samples.length,output=new Float32Array(n);
  const info={used:false,maxCpError:null,allocatedBytes:0,reason:null,cacheHits:0,cacheBytes:0,
    searchChecked:0,searchMismatch:0,audit:study.audit??'full',checked:0,searchMs:0,weightsMs:0,qrRows:0,qrRejected:0,qrBytes:0,qrMs:0};
  const byOwner=new Map();
  const assigned=levels.some(l=>l.grid.ownsWalls)?sampleOwners(levels,samples):null;
  row.localD=new Uint16Array(n);
  row.order=new Uint8Array(n);
  for(const key of ['gain','condition','fallbackRate','radiusOverD','residual']) row[key]=new Float32Array(n).fill(NaN);
  for(let i=0;i<n;i++) {
    const l=assigned?.[i]??levels.at(-1);
    if(!byOwner.has(l)) byOwner.set(l,[]);
    byOwner.get(l).push(i);
    row.owner[i]=levels.indexOf(l);
    row.localD[i]=l.grid.D;
  }
  if(study.wallBackend==='cpu') info.reason='CPU 기준 경로';
  else if(!gpu?.device||[...byOwner.keys()].some(l=>!l.field)) info.reason='GPU 밀도장 없음';
  const session=info.reason?null:pressureSession(gpu,768*2**20-(sim.allocatedBytes??0),[...byOwner.keys()]);
  const pending=[],parts=new Set();
  let serial=0;
  try {
    for(const [level,ids] of byOwner){
      const {grid,rho}=level;
      const cache=options.study&&prepareWeights(level,ids.map(i=>samples[i]),study,options.planEpoch,geometry,version,gpu?.device);
      const {batchSize,radius}=study.support==='physical'?
        planSupport({h:1/grid.D,rNormal:study.radiusOverD,rTangent:study.tangentOverD}):
        planSupport({h:1,rNormal:3.2});
      for(let start=0;start<ids.length;start+=batchSize){
        if(checkpoint) await checkpoint();
        const batchIds=ids.slice(start,start+batchSize);
        const offsets=new Uint32Array(batchIds.length+1),cells=[],weights=[],qr=[];
        let neighbors;
        if(!info.reason&&study.wallBackend==='gpu'&&batchIds.some(i=>!cache.rows.has(samples[i].id))){
          const t=performance.now();
          try {
            neighbors=await session.neighbors(grid,batchIds.map(i=>samples[i]),radius);
          } catch(error) {info.reason=error.message;}
          info.searchMs+=performance.now()-t;
        }
        const t=performance.now();
        for(const [j,i] of batchIds.entries()){
          offsets[j]=cells.length;
          const p=samples[i];
          let st=cache?.rows.get(p.id);
          const audit={};
          if(st) info.cacheHits++;
          else {
            st=wallStencil(level,p,study,neighbors?.(j),audit);
            if(neighbors){
              const reference=wallStencil(level,p,study,undefined,audit);
              info.searchChecked++;
              if(!sameStencil(reference,st)){
                info.searchMismatch++;
                info.reason='GPU 후보와 CPU 전수 이웃 불일치';
                st=reference;
              }
            }
            if(!st) {
              row.reasons[i]=audit.reason??'rank';
              continue;
            }
            if(st.points&&st.order===2&&st.condition<500&&st.gain<10)
              qr.push({points:st.points,order:2,st,j});
            delete st.points;
            const bytes=st.indices.length*20+640;
            if(cache&&cache.bytes+bytes<16*2**20) {
              st.indices=Uint32Array.from(st.indices);
              st.addresses=Uint32Array.from(st.addresses);
              st.bytes=bytes;
              st.signature=signature(p);
              cache.rows.set(p.id,st);
              cache.bytes+=bytes;
            }
          }
          let sum=0;
          for(let k=0;k<st.indices.length;k++) sum+=(level.deltaRho?.[st.indices[k]]??(rho[st.indices[k]]-1))*st.weights[k];
          if(!Number.isFinite(sum)) {row.reasons[i]='nonfinite';continue;}
          row.values[i]=2*sum/(3*U**2);
          row.valid[i]=1;
          row.order[i]=st.order;
          row.gain[i]=st.gain;
          row.condition[i]=st.condition;
          row.residual[i]=st.residual;
          row.radiusOverD[i]=st.radiusOverD;
          row.fallbackRate[i]=localFallback(grid.boundary,st.indices,p.partId)??NaN;
          if(!info.reason){cells.push(...st.addresses);weights.push(...(st.gpuWeights??st.weights));}
        }
        info.weightsMs+=performance.now()-t;
        if(!cells.length||info.reason) continue;
        offsets[batchIds.length]=cells.length;
        if(qr.length) {
          const startQR=performance.now();
          try {
            const fit=await gpuQR(gpu,qr,768*2**20-(sim.allocatedBytes??0)-session.bytes);
            info.qrBytes=Math.max(info.qrBytes,fit.allocatedBytes);
            for(const [k,{st,j}] of qr.entries()){
              const w=fit.weights[k];
              if(!w||w.some((v,u)=>Math.abs(v-st.weights[u])>1e-4)){
                info.qrRejected++;
                continue;
              }
              let sum=0;
              for(let u=0;u<w.length;u++) sum+=w[u]*(level.deltaRho?.[st.indices[u]]??(rho[st.indices[u]]-1));
              if(Math.abs(2*sum/(3*U**2)-row.values[batchIds[j]])>5e-5){info.qrRejected++;continue;}
              info.qrRows++;
              if(st.signature)st.gpuWeights=w;
              for(let u=0;u<w.length;u++) weights[offsets[j]+u]=w[u];
            }
          } catch(error){info.qrReason=error.message;info.qrRejected+=qr.length;}
          info.qrMs+=performance.now()-startQR;
        }
        const slot=serial++%2;
        await pending[slot];
        const batch={offsets,cells:Uint32Array.from(cells),weights:Float32Array.from(weights)};
        pending[slot]=session.apply(level,batch,slot,start).then(values=>{
          for(const [j,i] of batchIds.entries()) if(row.valid[i]){
            const v=output[i]=values[j];
            if(!Number.isFinite(v)) throw Error('GPU 벽면 압력 수치 오류');
          }
        }).catch(error=>{info.reason=error.message;});
      }
      info.cacheBytes+=cache?.bytes??0;
    }
  } finally {
    await Promise.all(pending);
    if(session&&!info.reason&&options.previous&&n){
      try {
        info.partial=await session.reduce(reductionInput(options.previous,samples,row,output));
      } catch(error){info.reason=error.message;}
    }
    if(session) Object.assign(info,session.dispose());
    info.cacheBytes+=info.retainedBytes??0;
    info.allocatedBytes+=info.qrBytes;
  }
  if(!info.reason){
    let lo=-1,hi=-1;
    for(let i=0;i<n;i++) if(row.valid[i]){
      if(lo===-1||output[i]<output[lo]) lo=i;
      if(hi===-1||output[i]>output[hi]) hi=i;
    }
    for(let i=0;i<n;i++) if(row.valid[i]){
      const id=samples[i].partId;
      if(info.audit==='sample'&&parts.has(id)&&i%64&&i!==lo&&i!==hi) continue;
      parts.add(id);
      info.checked++;
      info.maxCpError=Math.max(info.maxCpError??0,Math.abs(output[i]-row.values[i]));
    }
    if(info.maxCpError===null) info.reason='유효 벽면 표본 없음';
    else if(info.maxCpError>1e-4) info.reason='GPU 압력 대조 오차 초과';
    else {row.values=output;info.used=true;}
  }
  const valid=row.valid.reduce((n,x)=>n+x,0);
  info.invalid=n-valid;
  info.linearRows=row.order.reduce((n,x)=>n+Number(x===1),0);
  info.cpuWeights=valid-info.qrRows;
  info.cpuPressure=info.used?0:valid;
  return info;
}

export function projectDifferences(geometry,samples,pairs) {
  const mask=pairs.map(p=>p.deltaCp!==null);
  const signed=projectSurface(geometry,samples,pairs.map(p=>p.deltaCp),mask);
  signed.absolute=projectSurface(geometry,samples,pairs.map(p=>Math.abs(p.deltaCp)),mask).Cp;
  return signed;
}

export async function surfaceStudy(sim,geometry,options={}) {
  const {surfaceMode:mode,distancesOverD,steps,previous,checkpoint}=options;
  const levels=sim.levels??[sim], tree=options.tree??levels.at(-1).grid.boundary?.tree;
  if(mode!=='wall' && (mode!=='offset' || !Array.isArray(distancesOverD) || !distancesOverD.length ||
    distancesOverD.some(r=>!(r>0 && Number.isFinite(r))))) throw RangeError('표면 거리 설정 오류');
  const plan=surfaceSamples(geometry,tree,options.partitionTree), {samples}=plan, n=samples.length;
  if(options.study?.frame==='curvature'||options.study?.refinement==='owned') estimateCurvature(samples);
  const rows=(mode==='wall'?[0]:distancesOverD).map(distanceOverD=>({distanceOverD,values:new Float64Array(n),
    valid:new Uint8Array(n),owner:new Int16Array(n).fill(-1),reasons:new Array(n)}));
  let gpu;
  if(mode==='wall') gpu=await reconstruct(sim,levels,samples,rows[0],options,geometry,plan.sampleVersion);
  else for(let i=0;i<n;i++) {
    if(checkpoint && i%1024===0) await checkpoint();
    for(const row of rows) row.reasons[i]=offset(levels,tree,samples[i],row.distanceOverD,row,i);
  }
  const {D:d,angle}=levels.at(-1).grid;
  if(mode==='wall') {
    for(const [id,part] of Object.entries(plan.byPart)){
      const g=(levels.find(l=>l.grid.ownsWalls&&Object.hasOwn(l.grid.boundary.hitsById,id))??levels.at(-1)).grid;
      const links=g.boundary?.hitsById?.[id]??null,midpoints=g.boundary?.fallbackById?.[id]??0;
      Object.assign(part,{wallD:g.D,links,midpoints,linkFallbackRate:links?midpoints/links:null,
        causes:g.boundary?.fallbackCauses?.[id]??{},expanded:0});
    }
    if(options.study?.expand) for(const [i,p] of samples.entries())
      if(rows[0].radiusOverD[i]*rows[0].localD[i]>3.2001) plan.byPart[p.partId].expanded++;
  }
  const record={...plan,rows,steps,mode,d,angle,stable:options.stable,planEpoch:options.planEpoch};
  const summary=compareSurfaces(previous,record);
  if(gpu) {
    const part=gpu.partial;
    if(gpu.used&&part&&summary.commonCount){
      const area=summary.commonAreaD2;
      part.matches=part.count===summary.commonCount&&Math.abs(part.area-area)<=1e-5*area&&
        Math.abs(part.absolute/part.area-summary.mae)<=1e-5*Math.max(1,summary.mae)&&
        Math.abs(part.signed/part.area-summary.bias)<=1e-5*Math.max(1,summary.mae);
      if(!part.matches) gpu.reductionReason='GPU 부분합 불일치 · CPU 전수 합계 사용';
    }
    summary.gpu=gpu;
    const areas=new Map();
    for(const [i,p] of samples.entries()){
      const d=rows[0].localD[i];
      if(!areas.has(d)) areas.set(d,{d,area:0,valid:0});
      const r=areas.get(d);
      r.area+=p.areaD2;
      if(rows[0].valid[i]) r.valid+=p.areaD2;
    }
    summary.levelAreas=[...areas.values()].sort((a,b)=>a.d-b.d);
    summary.quality={};
    for(const key of ['gain','condition','fallbackRate','radiusOverD','residual']){
      const values=rows[0][key].filter(Number.isFinite).sort();
      summary.quality[key]={count:values.length,peak:values.at(-1)??null,p95:values[Math.ceil(values.length*.95)-1]??null};
    }
  }
  const result={record,summary,...projectSurface(geometry,samples,rows[0].values,rows[0].valid)};
  if(mode==='wall'&&options.study){
    if(options.study.exportPairs) summary.samples=samples.map(({id,partId,side,areaD2,pointD},i)=>
      ({id,partId,side,areaD2,pointD,...observation(record,i)}));
    if(previous && summary.commonCount && previous.stable && record.stable && !summary.ownership.reducedAreaD2){
      const pairs=pairWallSamples(previous,record);
      result.delta=projectDifferences(geometry,samples,pairs);
      if(options.study.exportPairs) summary.pairs=pairs;
    }
  }
  return result;
}
