// 동위치 3차원 유한체적 격자에서 정상 SIMPLE과 SSTm 수송을 결합한다.
import {solveCorrection} from './fvm-mg.js';
import {lineSolve,channelAcceleration} from './fvm-lines.js';
import {fvmConditions} from './conditions.js';
import {boxMesh,dot,leastSquares} from './fvm-mesh.js';
import {integrateTraction} from './loads.js';
import {sst,wallFrequency} from './sst.js';

export const criteria=Object.freeze({id:'SIMPLE-SSTm-1',window:10,relative:1e-5,imbalance:.0005,range:.0005});
const axes=[0,1,2],zero=()=>[0,0,0];
const mix=(f,a,b)=>a+f.weight*(b-a);
const sumSquares=a=>a.reduce((s,v)=>s+v*v,0);
const fixedPressure=(f,c)=>f.type==='outlet'||f.type==='inlet'&&c.inletPressurePa!==undefined;

export function fluxBalance(n,faces){
  const balance=new Float64Array(n);
  for(const f of faces){
    balance[f.owner]+=f.massFlux;
    if(f.neighbour!=null)balance[f.neighbour]-=f.massFlux;
  }
  return balance;
}

function gradient({cells,faces,nonOrthogonal},field,boundary){
  if(nonOrthogonal)return leastSquares({cells,faces},field,boundary);
  const grad=cells.map(zero);
  for(const f of faces){
    const {owner:a,neighbour:b,areaVector:S}=f;
    const v=b==null?(boundary(f)??field[a]):mix(f,field[a],field[b]);
    for(const d of axes){
      grad[a][d]+=(v-field[a])*S[d]/cells[a].V;
      if(b!=null)grad[b][d]-=(v-field[b])*S[d]/cells[b].V;
    }
  }
  return grad;
}

function prescribed(f,c,d){
  if(f.type==='wall')return 0;
  if(f.type==='inlet'&&!fixedPressure(f,c))return c.inflow[d];
  if(f.type==='slip')return Math.abs(f.normal[d])>1-1e-8?0:null;
  return null;
}

function scalarWall(f,c,key){
  if(f.type==='wall')return key==='k'?0:wallFrequency(c.nuM2S,f.distance);
  return f.type==='inlet'?c[key]:null;
}

function updateSst(mesh,c){
  const {cells}=mesh;
  const velocity=axes.map(d=>gradient(mesh,cells.map(a=>a.u[d]),f=>prescribed(f,c,d)));
  const [gk,gw]=['k','omega'].map(key=>gradient(mesh,cells.map(a=>a[key]),f=>scalarWall(f,c,key)));
  for(const [i,a] of cells.entries()){
    let strain2=0,rotation2=0;
    for(const d of axes)for(const j of axes){
      const x=velocity[d][i][j],y=velocity[j][i][d];
      strain2+=.5*(x+y)**2;
      rotation2+=.5*(x-y)**2;
    }
    Object.assign(a,sst(a.k,a.omega,a.wallDistance,c.nuM2S,strain2,Math.sqrt(rotation2),
      dot(gk[i],gw[i]),c.densityKgM3));
  }
  return velocity;
}

// 면마다 하나의 확산계수와 상류 대류항을 두고 동일한 행렬을 잔차와 반복에 쓴다.
function transport({cells,faces,nonOrthogonal,order,lines},field,diffusion,source,sink,boundary,relax,sweeps=5){
  const diag=cells.map((c,i)=>c.V*(sink?.[i]??0));
  const rhs=cells.map((c,i)=>c.V*source[i]);
  const gradients2=order===2?gradient({cells,faces,nonOrthogonal},field,boundary):null;
  const neighbours=cells.map(()=>[]);
  const gradients=nonOrthogonal?leastSquares({cells,faces},field,boundary):null;
  for(const f of faces){
    const {owner:a,neighbour:b,massFlux:m}=f;
    const geometry=f.scale??f.area/f.distance;
    if(gradients&&(b!=null||boundary(f)!=null)){
      const g=axes.map(d=>mix(f,gradients[a][d],gradients[b??a][d]));
      const gamma=b!=null?mix(f,diffusion[a],diffusion[b]):f.type==='wall'?diffusion.wall??diffusion[a]:diffusion[a];
      const flux=gamma*dot(g,f.perp)-m*dot(g,f.skew);
      rhs[a]+=flux;
      if(b!=null)rhs[b]-=flux;
    }
    if(gradients2&&b!=null&&m){
      const up=m>0?a:b,delta=f.center.map((x,d)=>x-cells[up].center[d]);
      const extrapolated=field[up]+dot(gradients2[up],delta);
      const limited=Math.max(Math.min(field[a],field[b]),Math.min(Math.max(field[a],field[b]),extrapolated));
      const extra=m*(limited-field[up]);
      rhs[a]-=extra;rhs[b]+=extra;
    }
    if(b!=null){
      const D=mix(f,diffusion[a],diffusion[b])*geometry;
      const left=D+Math.max(m,0),right=D+Math.max(-m,0);
      diag[a]+=left;diag[b]+=right;
      neighbours[a].push([b,right]);neighbours[b].push([a,left]);
    }else{
      const value=boundary(f);
      if(value==null)diag[a]+=m;
      else{
        const D=(f.type==='wall'&&diffusion.wall!=null?diffusion.wall:diffusion[a])*geometry;
        diag[a]+=D;rhs[a]+=(D-m)*value;
      }
    }
  }
  const defect=i=>{
    let value=rhs[i]-diag[i]*field[i];
    for(const [j,d] of neighbours[i])value+=d*field[j];
    return value;
  };
  const residual2=sumSquares(field.map((_,i)=>defect(i)));
  if(lines)return {residual2,diag:lineSolve({lines,faces},field,diag,rhs,neighbours,relax,sweeps)};
  for(let i=0;i<field.length;i++){
    if(!(diag[i]>0))throw RangeError('수송 대각 계수 오류 · 셀 '+i);
    rhs[i]+=diag[i]*(1/relax-1)*field[i];
    diag[i]/=relax;
  }
  for(let s=0;s<sweeps;s++)for(let i=0;i<field.length;i++)field[i]+=defect(i)/diag[i];
  return {residual2,diag};
}

export function manufacturedError(n){
  const mesh=boxMesh({geometryId:'uniform',counts:[n,n,n],size:[1,1,1]});
  const exact=mesh.cells.map(c=>c.center.reduce((v,x)=>v*Math.sin(Math.PI*x),1));
  const field=exact.map(()=>0);
  for(const f of mesh.faces)f.massFlux=0;
  transport(mesh,field,exact.map(()=>1),exact.map(x=>3*Math.PI**2*x),null,()=>0,1,3*n*n);
  return Math.sqrt(sumSquares(field.map((x,i)=>x-exact[i]))/field.length);
}

function momentum(mesh,c,velocity){
  const {cells,faces}=mesh;
  const grad=gradient(mesh,cells.map(a=>a.p),f=>f.pressure);
  const gamma=cells.map(a=>c.muPaS+c.densityKgM3*a.nut);
  gamma.wall=c.muPaS;
  // 2μS의 전치 구배 항. 상수 점성·비압축성에서는 발산이 0이다.
  if(velocity)for(const f of faces){
    const {owner:a,neighbour:b}=f;
    if(b==null)continue;
    for(const d of axes)for(const j of axes){
      const tau=f.areaVector[j]*mix(f,gamma[a]-c.muPaS,gamma[b]-c.muPaS)*
        mix(f,velocity[j][a][d],velocity[j][b][d]);
      grad[a][d]-=tau/cells[a].V;grad[b][d]+=tau/cells[b].V;
    }
  }
  let residual2=0;
  for(const d of axes){
    const field=cells.map(a=>a.u[d]);
    const system=d!==0&&mesh.lines?{...mesh,lines:null}:mesh;
    const result=transport(system,field,gamma,grad.map(g=>-g[d]+(d===0?c.drive:0)),null,f=>prescribed(f,c,d),.65*c.relax);
    residual2+=result.residual2;
    for(const [i,a] of cells.entries()){
      a.u[d]=field[i];
      a.mobility[d]=a.V/result.diag[i];
    }
  }
  return Math.sqrt(residual2);
}

// Rhie–Chow 보간의 압력 차 계수는 압력 보정 행렬과 면 유량 갱신에서 재사용한다.
function predict(mesh,c){
  const {cells,faces}=mesh,grad=gradient(mesh,cells.map(a=>a.p),f=>f.pressure);
  for(const f of faces){
    const {owner:i,neighbour:j,normal}=f,a=cells[i],b=cells[j]??a;
    f.flux0=0;f.coeff=0;f.delta=0;
    if(f.type==='inlet'&&!fixedPressure(f,c))f.flux0=c.densityKgM3*dot(c.inflow,f.areaVector);
    else if(j!=null||fixedPressure(f,c)){
      for(const d of axes){
        const scale=c.densityKgM3*f.areaVector[d];
        const ua=a.u[d]+a.mobility[d]*grad[i][d],ub=b.u[d]+b.mobility[d]*grad[j??i][d];
        f.flux0+=scale*mix(f,ua,ub);
        const mobility=mix(f,a.mobility[d],b.mobility[d]);
        if(f.perp){
          const g=mix(f,grad[i][d],grad[j??i][d]);
          f.flux0-=c.densityKgM3*mobility*g*f.perp[d];
          f.coeff+=c.densityKgM3*mobility*f.parallel[d]*f.d[d]/dot(f.d,f.d);
        }else f.coeff+=scale*normal[d]*mobility/f.distance;
      }
      f.delta=a.p-(f.pressure??b.p);
    }
  }
}

export function pressureCpu({cells,faces,sweeps,pressure,mg}){
  for(const f of faces)f.massFlux=f.flux0+f.coeff*f.delta;
  const b=fluxBalance(cells.length,faces);
  let fallback;
  if(pressure==='multigrid'){
    const {correction,reason,...info}=solveCorrection({cells,faces,rhs:b.map(v=>-v)},mg);
    if(correction)return {correction,continuity:info.residuals[0],pressure:{method:pressure,...info}};
    fallback=reason;
  }
  const diag=cells.map(a=>a.links.reduce((s,l)=>s+faces[l.face].coeff,0));
  let x=new Float64Array(cells.length),next=x.slice();
  for(let s=0;s<sweeps;s++){
    for(let i=0;i<cells.length;i++){
      let rhs=-b[i];
      for(const l of cells[i].links)if(l.other!=null)rhs+=faces[l.face].coeff*x[l.other];
      next[i]=.2*x[i]+.8*rhs/diag[i];
    }
    [x,next]=[next,x];
  }
  return {correction:x,continuity:Math.sqrt(sumSquares(b)),pressure:{method:'jacobi',sweeps,fallback}};
}

function correct(mesh,correction,c,corrected){
  const grad=gradient(mesh,correction,f=>f.pressure==null?null:0);
  for(const [i,a] of mesh.cells.entries()){
    a.p+=.25*c.relax*(correction[i]-(c.drive?correction[0]:0));
    for(const d of axes)a.u[d]-=a.mobility[d]*grad[i][d];
  }
  if(!corrected)for(const f of mesh.faces)f.massFlux+=f.coeff*(correction[f.owner]-(correction[f.neighbour]??0));
}

function turbulence(mesh,c){
  const {cells}=mesh,result={};
  for(const [key,diff,src,sink] of [['k','dk','pk','sk'],['omega','dw','pw','sw']]){
    const field=cells.map(a=>a[key]),gamma=cells.map(a=>a[diff]*c.densityKgM3);
    gamma.wall=c.muPaS;
    const solved=transport(mesh,field,gamma,cells.map(a=>a[src]*c.densityKgM3),
      cells.map(a=>a[sink]*c.densityKgM3),f=>scalarWall(f,c,key),.55*c.relax);
    result[key]=Math.sqrt(solved.residual2);
    for(const [i,a] of cells.entries())a[key]=field[i];
  }
  return result;
}

export function diagnostics({faces,cells},c){
  const walls=[],wallShearPa=[],yPlus=[];
  let inlet=0,outlet=0;
  for(const f of faces){
    if(f.periodic){inlet+=f.massFlux;outlet+=f.massFlux;}
    if(f.type==='inlet')inlet-=f.massFlux;
    if(f.type==='outlet')outlet+=f.massFlux;
    if(f.type!=='wall')continue;
    const a=cells[f.owner],un=dot(a.u,f.normal);
    const shearPa=a.u.map((v,i)=>c.muPaS*(v-un*f.normal[i])/f.distance);
    const shear=Math.hypot(...shearPa);
    wallShearPa.push(shear);
    yPlus.push(f.distance*Math.sqrt(shear/c.densityKgM3)/c.nuM2S);
    if(f.load)walls.push({areaM2:f.area,normal:f.normal.map(x=>-x),pressurePa:a.p-c.pressurePa,shearPa});
  }
  const loads=walls.length?integrateTraction(walls,c):null;
  return {loads,wallShearPa,yPlus,inlet,outlet,imbalance:inlet>0?Math.abs(outlet-inlet)/inlet:null};
}

function validate(cells,iteration){
  for(const [i,c] of cells.entries()){
    for(const key of ['k','omega'])if(!Number.isFinite(c[key])||c[key]<=0)
      throw RangeError(key+' 오류 · 셀 '+i+' · 반복 '+iteration);
    if(![...c.u,c.p,c.nut].every(Number.isFinite))throw RangeError('수치 발산 · 셀 '+i+' · 반복 '+iteration);
  }
}

function periodicMesh(mesh){
  const key=i=>mesh.cells[i].center.slice(1).join();
  const starts=new Map(mesh.faces.filter(f=>f.type==='inlet').map(f=>[key(f.owner),f]));
  const cells=mesh.cells.map(c=>({...c,links:[]}));
  const faces=mesh.faces.filter(f=>f.type!=='inlet').map((f,i)=>{
    if(f.type==='outlet'){
      const peer=starts.get(key(f.owner));
      if(!peer||Math.abs(f.area-peer.area)>f.area*1e-8)throw RangeError('주기 면 불일치');
      starts.delete(key(f.owner));
      f={...f,type:'internal',neighbour:peer.owner,periodic:true,
        weight:f.distance/(f.distance+peer.distance),distance:f.distance+peer.distance};
    }
    cells[f.owner].links.push({face:i,sign:1,other:f.neighbour});
    if(f.neighbour!=null)cells[f.neighbour].links.push({face:i,sign:-1,other:f.owner});
    return f;
  });
  if(starts.size)throw RangeError('주기 면 누락');
  return {cells,faces};
}

export function* fvmSteps(mesh,input,options={}){
  const {iterations=400,turbulent=true,initial=[],signal,pressure,mg,periodic,adaptive=false,secondOrder=false}=options;
  if(options.coupledLines&&(mesh.geometryId!=='channel'||!turbulent||periodic||adaptive||secondOrder||
    pressure!=='multigrid'||input.inletPressurePa==null))throw RangeError('선 결합은 개방 압력 구동 SST 채널과 다중격자 전용');
  if(secondOrder){
    if(periodic||mesh.nonOrthogonal)throw RangeError('2차 대류항은 개방 직교 격자 전용');
    const base=yield* fvmSteps(mesh,input,{...options,secondOrder:false});
    if(base.numericalStatus!=='pass')return base;
    const advanced=yield* iterate(mesh,input,{...options,initial:base.cells},2);
    advanced.firstOrder={status:base.numericalStatus,history:base.history};
    return advanced;
  }
  return yield* iterate(mesh,input,{iterations,turbulent,initial,signal,pressure,mg,periodic,adaptive,coupledLines:options.coupledLines},1);
}

function* iterate(mesh,input,{iterations=400,turbulent=true,initial=[],signal,pressure,mg,periodic,adaptive=false,coupledLines},order){
  const conditions=fvmConditions(input),c={...conditions};
  if(!Number.isInteger(iterations)||iterations<1||iterations>10000)throw RangeError('반복 한도 오류');
  const closed=mesh.geometryId==='closed';
  if(closed&&(turbulent||initial.length||c.inletPressurePa!=null))throw RangeError('폐영역은 정지 상태 보존 시험만 지원');
  c.drive=0;c.relax=1;
  if(mesh.nonOrthogonal&&(periodic||pressure==='multigrid'))throw RangeError('비직교는 개방 Jacobi 전용');
  if(periodic){
    if(mesh.geometryId!=='channel'||c.inletPressurePa!=null||!Number.isFinite(periodic.gradientPaM)||
      periodic.gradientPaM<=0||c.dragAxis[0]!==1)throw RangeError('축 방향 주기 채널 구동 구배 필요');
    c.drive=periodic.gradientPaM;
    mesh=periodicMesh(mesh);
  }
  const start=closed?zero():c.inflow;
  const cells=mesh.cells.map((a,i)=>({...a,u:(initial[i]?.u??start).slice(),p:periodic?c.pressurePa:initial[i]?.p??c.pressurePa,
    k:initial[i]?.k??c.k,omega:initial[i]?.omega??c.omega,mobility:zero(),nut:0}));
  const faces=mesh.faces.map(f=>{
    if(f.type==='slip'&&!f.normal.some(x=>Math.abs(x)>1-1e-8))throw RangeError('축과 평행한 대칭 경계만 지원');
    const pressure=fixedPressure(f,c)?(f.type==='inlet'?c.inletPressurePa:c.pressurePa):null;
    const massFlux=['wall','slip'].includes(f.type)?0:c.densityKgM3*dot(start,f.areaVector);
    return {...f,pressure,massFlux};
  });
  if(initial.length===cells.length)for(const f of faces)if(f.neighbour!=null||fixedPressure(f,c)){
    const a=cells[f.owner],b=cells[f.neighbour]??a;
    f.massFlux=c.densityKgM3*dot(axes.map(d=>mix(f,a.u[d],b.u[d])),f.areaVector);
  }
  const state={cells,faces,order,nonOrthogonal:mesh.nonOrthogonal},history=[],base={};
  let converged=false,last,stopped,retries=0;
  validate(cells,0);
  const acceleration=coupledLines?channelAcceleration(state):null;
  let velocity=turbulent?updateSst(state,c):null;
  for(let step=1;step<=iterations;step++){
    signal?.throwIfAborted();
    const before=acceleration?.pack();
    const previous=adaptive&&history.length?{
      fields:cells.map(({u,p,k,omega})=>({u:u.slice(),p,k,omega})),flux:faces.map(f=>f.massFlux)
    }:null;
    const momentumL2=momentum(state,c,velocity);
    predict(state,c);
    const {correction,continuity,corrected,pressure:report}=yield {cells,faces,sweeps:64,pressure,mg};
    correct(state,correction,c,corrected);
    const residuals={momentum:momentumL2,continuity,...(turbulent?turbulence(state,c):{})};
    if(previous&&Object.keys(residuals).some(key=>residuals[key]>Math.max(1e-16,history.at(-1).residuals[key]))){
      cells.forEach((a,i)=>Object.assign(a,previous.fields[i]));
      faces.forEach((f,i)=>f.massFlux=previous.flux[i]);
      if(retries>=4||c.relax<=1/16){stopped='잔차 증가 · 완화 한도';break;}
      c.relax*=.5;
      retries++;step--;
      continue;
    }
    validate(cells,step);
    const relative={};
    for(const [key,x] of Object.entries(residuals)){
      if(!Number.isFinite(x))throw RangeError(key+' 발산 · 반복 '+step);
      if(x!==0)base[key]??=x;
      relative[key]=x===0?0:x/base[key];
    }
    last=diagnostics(state,c);
    const {imbalance,loads,yPlus}=last;
    const stable=loads!=null&&imbalance!=null&&imbalance<=criteria.imbalance&&
      Object.values(relative).every(v=>v<=criteria.relative)&&(!turbulent||yPlus.every(y=>y>0&&y<=1));
    const correctedContinuity=Math.sqrt(sumSquares(fluxBalance(cells.length,faces)));
    history.push({step,retries,relax:c.relax,pressure:report,correctedContinuity,residuals,relative,imbalance,Cd:loads?.Cd,Cl:loads?.Cl,stable});
    retries=0;
    const window=history.slice(-criteria.window);
    if(window.length===criteria.window&&window.every(r=>r.stable)&&['Cd','Cl'].every(key=>{
      const x=window.map(r=>r[key]);
      return Math.max(...x)-Math.min(...x)<=criteria.range;
    })){
      converged=true;
      break;
    }
    if(acceleration&&step>criteria.window&&step<iterations&&!stable)acceleration.accelerate(before);
    if(turbulent&&step<iterations)velocity=updateSst(state,c);
  }
  if(turbulent)updateSst(state,c);
  delete state.lines;
  if(last.loads)last.loads.provisional=!converged;
  const bulkMs=cells.reduce((s,a)=>s+a.V*dot(a.u,c.dragAxis),0)/cells.reduce((s,a)=>s+a.V,0);
  return {...state,...last,stopped,boundary:periodic?'periodic':closed?'closed':'open',history,bulkMs,criteria,conditions,meshId:mesh.meshId,geometryId:mesh.geometryId,
    model:turbulent?'Menter-1994-SSTm':'laminar',numericalStatus:!last.loads?'incomparable':converged?'pass':'fail'};
}

export function solveFvm(mesh,input,options){
  const steps=fvmSteps(mesh,input,options);
  let row=steps.next();
  while(!row.done)row=steps.next(pressureCpu(row.value));
  return row.value;
}
