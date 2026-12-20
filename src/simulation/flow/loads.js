// 실제 반사 분포로 벽 운동량과 모델 기준 모멘트를 적분하고 동기 구간별로 평균한다.
import { wallLink, returning } from './wall.js';
import { directions, opposite, weights } from './lbm.js';

const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
export const wallImpulse=(out,back,direction)=>direction.map(v=>(out+back)*v);

// 벽 일부만 하중을 집계하는 경우에도 정지 압력과 원점 기준 모멘트가 남는다.
export function restLoads(rows,stride=9,perLink=false){
  const result=new Float64Array(perLink?rows.length/stride*6:6);
  for(let i=0;i<rows.length;i+=stride){
    const d=i+stride-6,weight=rows[d]**2+rows[d+1]**2+rows[d+2]**2===1?1/18:1/36;
    const offset=perLink?6*i/stride:0;
    for(let j=0;j<6;j++)result[offset+j]+=2*weight*rows[d+j];
  }
  return result;
}

// 한 행은 두 분포 주소, 보간 계수, 유동축 방향, 모델축 모멘트 팔이다.
export function loadPlan(grid,origin,gpu=false,solver=grid.solver) {
  const {size,nx,ny,boundary:b,solid,basis,world,active}=grid;
  const addr=(k,i)=>gpu?i*size+k:19*k+i;
  const rows=[];
  const shifted=solver?.population==='shifted';
  const extended=grid.solver?.wallRule==='quadratic';
  const stride=extended?11:9;
  function link(k,i,q,geom) {
    if(active && !active[k]) return;
    const dir=directions[i], [x,y,z]=dir;
    const point=world(k%nx+geom*x,Math.floor(k/nx)%ny+geom*y,Math.floor(k/(nx*ny))+geom*z);
    const arm=point.map((v,j)=>v-origin[j]);
    rows.push(...wallLink(grid,k,i,opposite[i],dir,q,addr),
      ...dir,...cross(arm,basis.world(...dir)));
  }
  for(let k=0;k<size;k++) {
    if(b) {
      for(let t=b.offsets[k];t<b.offsets[k+1];t++) link(k,b.directions[t],b.q[t],b.qGeom[t]);
    } else if(solid[k]) {
      for(let i=1;i<19;i++) {
        const [a,y,z]=directions[i], fluid=k-a-nx*(y+ny*z);
        if(!solid[fluid]) link(fluid,i,.5,.5);
      }
    }
  }
  const centered=solver?.forceMode==='centered';
  const reference=centered?restLoads(rows,stride):null;
  const data=gpu?Float32Array.from(rows):Float64Array.from(rows);
  if(gpu) {
    const ids=new Uint32Array(data.buffer);
    for(let t=0;t<rows.length;t+=stride) {
      ids[t]=rows[t]; ids[t+1]=rows[t+1];
      if(extended) ids[t+3]=rows[t+3];
    }
    return {data,reference};
  }
  const sum=new Float64Array(6);
  let steps=0;
  function add(input) {
    steps++;
    for(let t=0;t<data.length;t+=stride) {
      const w=weights[data[t]%19],a=input[data[t]],b=returning(input,data,t,extended);
      const impulse=centered?(shifted?a+b:(a-w)+(b-w)):a+b+(shifted?2*w:0);
      for(let j=0;j<6;j++) sum[j]+=impulse*data[t+stride-6+j];
    }
  }
  return {data,reference,add,take(){
    const result=Array.from(sum,(v,i)=>v+(reference?steps*reference[i]:0));
    sum.fill(0);steps=0;
    return result;
  }};
}

export function summarizeLoads(values,c) {
  const [Cd,Cl,Cs,...moment]=values;
  const Cm=moment.reduce((s,v,i)=>s+v*c.reference.eS[i],0);
  const result={coefficients:{Cd,Cl,Cs,Cm}};
  if(c.dynamicPressurePa) {
    const scale=c.dynamicPressurePa*c.areaM2;
    result.dimensional={dragN:Cd*scale,liftN:Cl*scale,sideN:Cs*scale,
      momentNm:moment.map(v=>v*scale*c.momentLengthM),CdA:Cd*c.areaM2,dragPowerW:Cd*scale*c.speedMs};
  }
  return result;
}

export function loadMonitor({conditions:c,D,ramp,period,loadError}) {
  if(!c?.requestLoads) return;
  if(loadError) return {record:()=>({state:'unavailable',reason:loadError})};
  const d=c.levels.at(-1).d, substeps=d/D;
  const factor=2/(period*substeps*c.uLat**2*d**2*c.reference.areaOverD2);
  const history=[];
  let last=0,result={state:'collecting'};
  function record(end,raw,converged) {
    if(end<=last) return result;
    if(end-last!==period || end-period<ramp) history.length=0;
    const full=end-last===period && end-period>=ramp;
    last=end;
    if(!full) return result={state:'collecting'};
    if(!raw || raw.length!==6 || !raw.every(Number.isFinite)) throw new RangeError('벽 운동량 누락 또는 수치 오류');
    const values=raw.map((v,j)=>v*factor/(j<3?1:c.reference.momentLengthOverD));
    history.push(values);
    if(history.length<3) return result={state:'collecting'};
    if(history.length>3) history.shift();
    const mean=values.map((_,i)=>history.reduce((s,v)=>s+v[i],0)/3);
    const windows=history.map(v=>summarizeLoads(v,c).coefficients);
    const stable=converged && Object.keys(windows[0]).every(key=>{
      const a=windows.map(w=>w[key]);
      return Math.max(...a)-Math.min(...a)<=Math.max(.0001,.01*Math.abs((a[0]+a[1]+a[2])/3));
    });
    const samples=stable?3*period:period;
    return result={state:stable?'stable':'preview',startStep:end-samples,endStep:end,samples,
      ...summarizeLoads(stable?mean:values,c)};
  }
  return {record};
}


// 물체의 외향 법선, 기준압을 뺀 압력과 물체에 작용하는 점성 전단응력을 적분한다.
export function integrateTraction(faces,{dynamicPressurePa,areaM2,dragAxis,liftAxis}){
  const vector=a=>a?.length===3&&a.every(Number.isFinite);
  const unit=a=>vector(a)&&Math.abs(Math.hypot(...a)-1)<1e-8;
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  if(!faces.length||![areaM2,dynamicPressurePa,areaM2*dynamicPressurePa].every(x=>Number.isFinite(x)&&x>0)||
    !unit(dragAxis)||!unit(liftAxis)||Math.abs(dot(dragAxis,liftAxis))>1e-8)throw Error('하중 기준량·축 오류');
  const pressureN=[0,0,0],viscousN=[0,0,0];
  for(const {areaM2:a,normal,pressurePa,shearPa} of faces){
    if(!unit(normal)||!vector(shearPa)||!(Number.isFinite(a)&&a>0&&Number.isFinite(pressurePa))||
        Math.abs(dot(normal,shearPa))>1e-8*Math.max(1,Math.hypot(...shearPa)))throw Error('벽면 하중 표본 오류');
    for(let i=0;i<3;i++){
      pressureN[i]-=pressurePa*normal[i]*a;
      viscousN[i]+=shearPa[i]*a;
    }
  }
  const forceN=pressureN.map((v,i)=>v+viscousN[i]);
  const coefficient=axis=>dot(forceN,axis)/(dynamicPressurePa*areaM2);
  return {pressureN,viscousN,forceN,Cd:coefficient(dragAxis),Cl:coefficient(liftAxis)};
}
