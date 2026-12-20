// DFG 2D-1 전용 유체와 원통 교점, 압력 탐침을 고정한다.
import { domain, inlet } from './domain.js';
import { directions } from './lbm.js';
import { resolveConditions, tau, collisionRates } from './conditions.js';
export { inlet };

export const version='1.0';
export const dfg={
  source:'https://wwwold.mathematik.tu-dortmund.de/~featflow/en/benchmarks/cfdbenchmarking/flow/dfg_benchmark1_re20.html',
  Cd:{id:'Cd',unit:'1',reference:5.57953523384,errorKind:'relative',tolerance:.05},
  Cl:{id:'Cl',unit:'1',reference:.010618948146,tolerance:.002},
  pressure:{id:'Δp',unit:'Pa',reference:.11752016697,errorKind:'relative',tolerance:.05},
  flux:{id:'질량 유량 차이',unit:'%',reference:0,tolerance:.5},
};

function cylinder(g) {
  const {nx,ny,index,D:d,size,solid}=g;
  const offsets=new Uint32Array(size+1),dirs=[],distances=[];
  const r2=d*d/4;
  for(let y=0;y<ny;y++) for(let x=1;x<nx-1;x++) {
    const k=index(x,y,0),dx=x-.5-2*d,dy=y+.5-2*d;
    const c=dx*dx+dy*dy-r2;
    if(c<=0) {solid[k]=1;continue;}
    if(c>2*d+4) continue;
    for(let i=1;i<19;i++){
      const [u,v]=directions[i],a=u*u+v*v,b=dx*u+dy*v;
      const disc=b*b-a*c;
      if(!a||b>=0||disc<0) continue;
      const t=(-b-Math.sqrt(disc))/a;
      if(t>1) continue;
      offsets[k+1]++;
      dirs.push(i);
      distances.push(t);
    }
  }
  for(let k=1;k<=size;k++) offsets[k]+=offsets[k-1];
  const storage=g.solver.storage==='f64'?Float64Array:Float32Array;
  const q=storage.from(distances);
  const directionIds=Uint8Array.from(dirs);
  g.boundary={q,qGeom:q,offsets,directions:directionIds,distance(k,i){
    for(let j=offsets[k];j<offsets[k+1];j++) if(directionIds[j]===i) return q[j];
    return 0;
  }};
}

export function buildCase(id,d,solver={}) {
  if(id!=='dfg'||![10,20,40,80,160].includes(d)) throw Error('DFG 격자 조건 불일치');
  const grid=domain(null,270,d,{dims:[22*d+2,41*d/10,1],offset:[2*d-1,2*d,2*d-.5]});
  grid.channel=true;
  if(!['mixed','f64','f64q32'].includes(solver.storage??'mixed')) throw Error('DFG 저장 정밀도 불일치');
  grid.solver={...solver};
  cylinder(grid);
  return {grid,config:dfgConfig(d,grid.solver)};
}

export function dfgConfig(d,solver={}) {
  const id='dfg',uLat=solver.uLat??.04;
  if(![.01,.02,.04].includes(uLat)) throw Error('DFG 격자 속도 불일치');
  // z 한 셀의 폭이 D/d이므로 A/D²=1/d를 적용하면 단위 폭 계수를 얻는다.
  const conditions=resolveConditions({requestLoads:true,areaOverD2:1/d,momentLengthOverD:1,originD:[2,2,0]},[d]);
  Object.assign(conditions,{mode:'benchmark',caseId:id,caseVersion:version,reD:20,uLat,
    densityKgM3:1,nu:.001,lengthM:.1,speedMs:.2});
  const t=tau(d,conditions);
  conditions.levels=[{...collisionRates(solver,t),d,uLat,tau:t,omega:1/t,dtS:uLat*conditions.lengthM/(d*conditions.speedMs)}];
  const scale=d*(.04/uLat);
  const ramp=80*scale;
  const config={solver,D:d,conditions,ramp,period:4*scale,minSteps:ramp+1100*scale,maxSteps:ramp+5500*scale};
  return config;
}

export function pressureDrop(g,rho) {
  const d=g.D;
  function probe(x,sign) {
    let sum=0;
    for(const y of [2*d-1,2*d]) {
      const k=g.index(x,y,0);
      if(g.solid[k]||g.solid[k+sign]) return NaN;
      sum+=(1.5*rho[k]-.5*rho[k+sign])/2;
    }
    return sum;
  }
  return (probe(1.5*d,-1)-probe(2.5*d+1,1))*25/3;
}

export function outletResidual({grid:g,velocity:v,rho},nu) {
  let peak=0;
  for(let y=0;y<g.ny;y++) {
    const k=g.index(g.nx-1,y,0);
    const dx=v[3*k-3]-v[3*k-6];
    const face=g.solver?.outletRule==='face';
    const pressure=(face?.5*(rho[k]+rho[k-1]):rho[k])-1;
    const gradient=face?2*dx-v[3*k-6]+v[3*k-9]:dx;
    peak=Math.max(peak,Math.abs(pressure/3-nu*gradient),nu*Math.abs(v[3*k+1]-v[3*k-2]));
  }
  return peak;
}
