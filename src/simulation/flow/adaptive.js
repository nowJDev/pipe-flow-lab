// 부품별 교점으로 국소 격자를 선택하고 같은 시각의 해상도 차이를 구한다.
import { U } from './lbm.js';
import { levelsAt } from './blocks.js';
import { interpolate } from './sample.js';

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
        if(p.every((v,j)=>v>=2&&v<[nx,ny,nz][j]-2)) continue;
        const key=p.join(',');
        const score=value[i]/peaks[i];
        if(score>(candidates.get(key)?.score??0)) candidates.set(key,{p,score});
      }
    }
  }
  const lo=g.offset.map(v=>v-2*d+2),hi=lo.map((v,j)=>v+[nx,ny,nz][j]-4);
  const result={d,candidates:candidates.size,selected:0,lo,hi,peaks};
  for(const {p} of [...candidates.values()].sort((a,b)=>b.score-a.score)) {
    const start=p.map((v,j)=>v+g.offset[j]-2*d);
    const a=start.map((v,j)=>Math.min(lo[j],v)),b=start.map((v,j)=>Math.max(hi[j],v+8));
    if(b.reduce((n,v,j)=>n*(v-a[j]+4),1)>g.size+extraSlots) continue;
    lo.splice(0,3,...a);
    hi.splice(0,3,...b);
    result.selected++;
  }
  return result;
}
