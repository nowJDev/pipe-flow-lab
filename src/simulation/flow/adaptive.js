// 부품별 교점으로 국소 격자를 선택하고 같은 시각의 해상도 차이를 구한다.
import { U } from './lbm.js';
import { levelsAt } from './blocks.js';
import { interpolate } from './sample.js';

function wallOptions(job) {
  const {study,maxD,population}=job;
  if(job.requestedGrid!=='local'||!study||typeof study!=='object'||Array.isArray(study)||job.surfaceMode!=='wall')
    throw RangeError('벽면 연구 요청이 필요합니다.');
  const defaults={levels:maxD===128?[64,128]:[maxD],support:'cells',radiusOverD:undefined,tangentOverD:undefined,
    frame:'isotropic',regularization:0,refinement:'geometry',wallBackend:'cpu',audit:'full',
    exportPairs:false,collision:'bgk',lambda:3/16,planD:128,shiftCells:0,wakeD:0,normalized:false,expand:false};
  const o={...defaults,...study};
  if(Object.keys(study).some(k=>!Object.hasOwn(defaults,k))||!Array.isArray(o.levels)||!o.levels.length||
    o.levels.some((d,i)=>![32,64,128,256,512].includes(d)||d<=o.levels[i-1])||o.levels.at(-1)!==maxD||
    !['cells','physical'].includes(o.support)||!['isotropic','curvature'].includes(o.frame)||
    (o.support==='physical'?!(Number.isFinite(o.radiusOverD)&&o.radiusOverD>0&&o.radiusOverD*maxD<=12.8):o.radiusOverD!==undefined)||
    o.tangentOverD!==undefined&&(o.support!=='physical'||!Number.isFinite(o.tangentOverD)||o.tangentOverD<=0||o.tangentOverD*maxD>12.8)||
    ![0,1e-8].includes(o.regularization)||!['geometry','error','protected','owned'].includes(o.refinement)||
    ![0,.25,.5].includes(o.shiftCells)||maxD===512&&o.refinement!=='owned'||
    o.refinement==='owned'&&(![256,512].includes(maxD)||o.levels.join(',')!==(maxD===512?'64,128,256,512':'64,128,256'))||
    typeof o.expand!=='boolean'||o.expand&&o.support!=='cells'||
    o.refinement!=='geometry'&&(o.wakeD||job.blockMode!=='tiles'||o.levels.length<2||o.levels[1]>128)||
    !['cpu','hybrid','gpu'].includes(o.wallBackend)||!['full','sample'].includes(o.audit)||
    !['bgk','trt','mrt'].includes(o.collision)||population==='shifted'&&(o.collision==='mrt'||job.doubleRead)||
    ![3/16,.25].includes(o.lambda)||![128,256,512].includes(o.planD)||
    ![0,256,512].includes(o.wakeD)||(o.wakeD!==0&&(maxD!==128||job.blockMode!=='tiles'))||
    typeof o.exportPairs!=='boolean'||typeof o.normalized!=='boolean'||(job.benchmarkSteps&&o.audit!=='full'))
    throw RangeError('벽면 연구 조건 또는 격자 단계가 올바르지 않습니다.');
  return o;
}

export function runOptions(job){
  const {surfaceMode='vertex',population='raw',distancesOverD,blockMode='box',dispatch='direct',
    workgroupSize=128,doubleRead=false,reduceFlux=false,layout='direction',benchmarkSteps}=job;
  const local=job.requestedGrid==='local';
  const opts={population,surfaceMode,distancesOverD,blockMode,dispatch,workgroupSize,doubleRead,reduceFlux,layout,benchmarkSteps};
  if(job.activeList!==undefined||job.compensated!==undefined||job.fluxVariant!==undefined){
    const {activeList=false,compensated=false,fluxVariant='specialized'}=job;
    if(!local||!benchmarkSteps||typeof activeList!=='boolean'||typeof compensated!=='boolean'||
       !['specialized','reference'].includes(fluxVariant))throw Error('성능 비교 후보 요청 오류');
    Object.assign(opts,{activeList,compensated,fluxVariant});
  }
  const research=job.schemaVersion==='4.0';
  if(research) opts.study=wallOptions(job);
  if(!['2.0','3.0','4.0'].includes(job.schemaVersion??'2.0')||
    !research&&job.study!==undefined||!research&&job.schemaVersion!=='3.0'&&Object.keys(opts).some(k=>job[k]!==undefined)||
    !['raw','shifted'].includes(population)||local&&!research&&population==='shifted'||
    !['vertex','offset','wall'].includes(surfaceMode)||surfaceMode!=='vertex'&&job.requestedGeometry!=='detail'||
    surfaceMode==='offset'&&(!Array.isArray(distancesOverD)||!distancesOverD.length||
      distancesOverD.length>16||new Set(distancesOverD).size!==distancesOverD.length||distancesOverD.some(x=>!Number.isFinite(x)||x<=0))||
    !['box','tiles'].includes(blockMode)||blockMode==='tiles'&&(!local||(!research&&job.maxD>128))||
    !['direct','indirect'].includes(dispatch)||dispatch==='indirect'&&blockMode!=='tiles'||
    !['direction','block'].includes(layout)||layout==='block'&&blockMode!=='tiles'||
    benchmarkSteps!==undefined&&(!local||![32,2128].includes(benchmarkSteps))||
    ![64,128,256].includes(workgroupSize)||typeof doubleRead!=='boolean'||typeof reduceFlux!=='boolean')
    throw new RangeError('격자·분포·표면 조건이 올바르지 않습니다.');
  return opts;
}

// 바깥 스텝 한 번의 최세밀 격자 갱신 횟수는 d/16이다.
export function stepBatch(d,doubleRead) {
  return d>128?Math.max(1,Math.floor(2048/d)):doubleRead?32:16;
}

export const comparisonStep=2128;
export function schedule(policy='fixed',maxD) {
  if (![32,64,128,256].includes(maxD) || (policy==='adaptive'&&maxD===256))
    throw new RangeError('지원하지 않는 국소 격자 상한입니다.');
  const candidates=[16,32,64,128,256].filter(d=>d<=maxD);
  return policy==='adaptive'?candidates:candidates.slice(1).reverse();
}

export function inspectShape({D:d,boundary:b}) {
  const ids=Object.keys(b.hitsById);
  const missing=ids.filter(id=>!b.hitsById[id]);
  const low=ids.filter(id=>b.hitsById[id]>0 && b.hitsById[id]<5);
  return {d,missing,low,hits:b.hitsById,fallback:b.fallback};
}

export function sampleResolution(sim,Cp,valid,loads,steps) {
  const levels=sim.levels??[sim], grids=levels.map(l=>l.grid);
  const wake=[];
  // 같은 풍향에서 물체 중심 하류의 두 고정 단면을 비교한다.
  for(const x of [.65,1]) for(let y=-4;y<=4;y++) for(let z=-4;z<=4;z++){
    const point=sim.grid.basis.world(x,y*.05,z*.05);
    const g=levelsAt(grids,point),l=levels[grids.indexOf(g)];
    const v=interpolate(g,l.velocity,g.local(...point),3);
    wake.push(v?v[0]/U:NaN);
  }
  return {d:grids.at(-1).D,steps,stable:loads?.state==='stable',...loads?.coefficients,
    wake,cp:Cp.map((v,i)=>valid[i]?v:NaN)};
}

function difference(a,b) {
  let sum=0,count=0;
  if(a.length===b.length) for(let i=0;i<a.length;i++) {
    const delta=a[i]-b[i];
    if(!Number.isFinite(delta)) continue;
    count++;
    sum+=Math.abs(delta);
  }
  return {count,mean:count?sum/count:null};
}

export function compareResolution(a,b) {
  const base={fromD:a?.d,toD:b.d,pass:false};
  if(!a) return {...base,reason:'추가 격자 비교 필요'};
  if(a.steps!==b.steps || a.d>=b.d) return {...base,reason:'대조 시각 또는 격자 불일치'};
  if(!a.stable || !b.stable || ![a.Cd,b.Cd,a.Cl,b.Cl].every(Number.isFinite))
    return {...base,reason:'동일 시각 하중 미확정'};
  const cp=difference(a.cp,b.cp),wake=difference(a.wake,b.wake);
  if(!cp.count || !wake.count) return {...base,reason:'공통 표본 없음'};
  const deltaCd=b.Cd-a.Cd,deltaCl=b.Cl-a.Cl;
  const pass=Math.abs(deltaCd)<=Math.max(.001,.01*Math.abs(b.Cd)) && Math.abs(deltaCl)<=.0005 && cp.mean<=.01;
  return {...base,common:cp.count,cpMAE:cp.mean,wakeMAE:wake.mean,deltaCd,deltaCl,pass,
    reason:pass?'격자 차이 목표 이내':'격자 차이 목표 초과'};
}

// 유효한 6개 이웃이 있는 셀에서 Δx를 포함한 세 중앙차분 지표를 구한다.
export function flowRefinement({grid:g,rho,velocity:u},extraSlots=Math.floor(g.size/2)) {
  const {D:d,nx,ny,nz,active,solid,index}=g;
  const strides=[1,nx,nx*ny],tiles=new Map(),peaks=[0,0,0];
  const valid=k=>active[k]&&!solid[k];
  const derivatives=new Float64Array(9);
  for(let z=3;z<nz-3;z++) for(let y=3;y<ny-3;y++) for(let x=3;x<nx-3;x++) {
    const k=index(x,y,z);
    if(!valid(k) || strides.some(h=>!valid(k-h)||!valid(k+h))) continue;
    let grad=0,pressure=0;
    for(let a=0;a<3;a++) {
      const h=strides[a];
      pressure+=((rho[k+h]-rho[k-h])/(3*U*U))**2;
      for(let j=0;j<3;j++) {
        const du=(u[3*(k+h)+j]-u[3*(k-h)+j])/(2*U);
        derivatives[3*a+j]=du;
        grad+=du*du;
      }
    }
    const t=derivatives;
    const curl=(t[5]-t[7])**2+(t[6]-t[2])**2+(t[1]-t[3])**2;
    const origin=[x,y,z].map(v=>Math.floor((v-2)/8)*8+2);
    const key=index(...origin);
    if(!tiles.has(key)) tiles.set(key,{origin,value:[0,0,0]});
    const {value}=tiles.get(key);
    [grad,pressure,curl].forEach((s,i)=>{
      if(!Number.isFinite(s)) throw RangeError('격자 정련 지표 수치 오류');
      value[i]=Math.max(value[i],Math.sqrt(s));
      peaks[i]=Math.max(peaks[i],value[i]);
    });
  }
  // 단계별 직육면체의 이미 확보된 타일은 유지한다. 바깥 후보는 최고점 순으로 넓힌다.
  const candidates=new Map(),list=[...tiles.values()];
  const cross=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  for(let i=0;i<3;i++) {
    list.sort((a,b)=>b.value[i]-a.value[i]);
    for(const {origin,value} of list.slice(0,Math.ceil(.05*list.length))) {
      if(!value[i]) continue;
      for(const offset of cross) {
        const p=origin.map((v,j)=>v+8*offset[j]);
        if(p.every((v,j)=>v>=2&&v<[nx,ny,nz][j]-2)&&(!g.tiles||active[index(...p)])) continue;
        const key=p.join(',');
        const score=value[i]/peaks[i];
        if(score>(candidates.get(key)?.score??0)) candidates.set(key,{p,score});
      }
    }
  }
  const lo=g.offset.map(v=>v-2*d+2),hi=lo.map((v,j)=>v+[nx,ny,nz][j]-4);
  const result={d,candidates:candidates.size,selected:0,lo,hi,peaks,tiles:[]};
  for(const {p} of [...candidates.values()].sort((a,b)=>b.score-a.score)) {
    const start=p.map((v,j)=>v+g.offset[j]-2*d);
    const a=start.map((v,j)=>Math.min(lo[j],v)),b=start.map((v,j)=>Math.max(hi[j],v+8));
    if(b.reduce((n,v,j)=>n*(v-a[j]+4),1)>g.size+extraSlots) continue;
    lo.splice(0,3,...a);
    hi.splice(0,3,...b);
    result.tiles.push(start);
    result.selected++;
  }
  return result;
}

// 같은 면의 두 격자값을 비교해 다음 레벨에서 벽 바깥 완충 영역을 넓힌다.
export function pressureRefinement(grid,previous,record,limit=32){
  const d=record.d*2,byId=new Map(previous.samples.map((p,i)=>[p.id,i]));
  const candidates=new Map(),a=previous.rows[0],b=record.rows[0];
  for(const [i,p] of record.samples.entries()){
    const j=byId.get(p.id);
    const missing=j===undefined||!a.valid[j]||!b.valid[i];
    const delta=missing?0:Math.abs(b.values[i]-a.values[j]);
    const thin=(grid.boundary.hitsById[p.partId]??0)<5;
    const rate=b.fallbackRate?.[i];
    const fallback=Number.isFinite(rate)?rate:(grid.boundary.fallbackById?.[p.partId]??0)/
      Math.max(1,grid.boundary.hitsById[p.partId]??0);
    if(!thin&&!missing&&!fallback&&delta<=.01)continue;
    const point=p.pointD.map((v,k)=>v+12*p.normal[k]/d);
    const tile=grid.basis.local(...point).map(v=>8*Math.floor(v*d/8));
    const key=tile.join(',');
    const score=(missing?4:0)+(thin?2:0)+fallback+Math.min(1,delta);
    const item=candidates.get(key);
    if(!item||score>item.score)candidates.set(key,{key,tile,score});
  }
  const ranked=[...candidates.values()].sort((a,b)=>b.score-a.score||a.key.localeCompare(b.key))
    .map(x=>x.tile);
  const tiles=ranked.slice(0,Math.max(0,limit));
  return {d,candidates:candidates.size,selected:tiles.length,tiles,reserve:ranked.slice(tiles.length)};
}
