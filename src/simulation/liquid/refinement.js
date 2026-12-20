// 좁은 통로의 연구용 혼합 간격 입자를 독립적으로 분할하고 보존량을 대조한다.
import {wallDistance,sweepInterval} from './boundaries.js';
import {local,world} from './vessels.js';
import {poseAt} from './pose.js';
import {kernel} from './neighbors.js';
export function fromState(s){
  return Array.from({length:s.n},(_,i)=>({
    id:s.id[i],phase:s.phase[i],units:8,mass:s.unit*1e-6*s.material.density,d:s.d,
    zone:s.inv.place[i],boundary:s.solid[i]>0,x:[s.x[i],s.y[i],s.z[i]],v:[s.u[i],s.v[i],s.w[i]],
  }));
}
const total=(rows,f)=>rows.reduce((sum,p)=>sum+f(p),0);
const energy=rows=>total(rows,p=>p.mass*Math.hypot(...p.v)**2/2);
function replace(rows,old,next){
  const mass=total(old,p=>p.mass);
  const momentumError=Math.hypot(...[0,1,2].map(k=>{
    const momentum=p=>p.mass*p.v[k];
    return total(old,momentum)-total(next,momentum);
  }));
  const volumeError=total(old,p=>p.units)-total(next,p=>p.units);
  if(volumeError||!(momentumError<=1e-5*mass))return {ok:false,reason:'balance'};
  const angular=(p,k)=>p.mass*(p.x[(k+1)%3]*p.v[(k+2)%3]-p.x[(k+2)%3]*p.v[(k+1)%3]);
  const angularError=Math.hypot(...[0,1,2].map(k=>total(old,p=>angular(p,k))-total(next,p=>angular(p,k))));
  if(!(angularError<=mass*old[0].d*1e-5))return {ok:false,reason:'angular',angularError};
  const index=rows.indexOf(old[0]);
  for(const p of old)rows.splice(rows.indexOf(p),1);
  rows.splice(index,0,...next);
  return {ok:true,volumeError,momentumError,angularError,energyChange:energy(next)-energy(old)};
}
export function refine(rows,index,capacity){
  const p=rows[index];
  if(rows.length+7>capacity)return {ok:false,reason:'capacity'};
  if(!p||p.parent!=null)return {ok:false,reason:'parent'};
  const children=Array.from({length:8},(_,i)=>({
    ...p,child:i,id:p.id+'/'+i,parent:p.id,units:1,d:p.d/2,mass:p.mass/8,v:[...p.v],
    x:p.x.map((v,k)=>v+(i&(1<<k)?1:-1)*p.d/4),
  }));
  return replace(rows,[p],children);
}
export function coarsen(rows,id){
  const group=rows.filter(p=>p.parent===id),first=group[0];
  if(group.length!==8||new Set(group.map(p=>p.id)).size!==8||
    group.some(p=>p.phase!==first.phase||p.zone!==first.zone||p.boundary))return {ok:false,reason:'zone'};
  const mass=total(group,p=>p.mass);
  const average=field=>[0,1,2].map(k=>total(group,p=>p.mass*p[field][k])/mass);
  return replace(rows,group,[{...first,parent:null,id,mass,d:2*first.d,units:8,x:average('x'),v:average('v')}]);
}
// 구속력과 외력을 제외한 대칭 점성 교환만 비교한다.
export function advanceMixed(rows,budget){
  let dt=budget;
  for(const p of rows)dt=Math.min(dt,.25*p.d/Math.hypot(...p.v));
  if(!(dt>0&&Number.isFinite(dt)))throw RangeError('혼합 시간 간격 오류');
  const impulse=rows.map(()=>[0,0,0]);
  for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++){
    const a=rows[i],b=rows[j],h=a.d+b.d;
    const q=1-a.x.reduce((v,x,k)=>v+(x-b.x[k])**2,0)/h**2;
    if(q<=0)continue;
    const weight=Math.min(.02,dt*1e-6/h**2)*q**3*a.mass*b.mass/(a.mass+b.mass);
    for(let k=0;k<3;k++){
      const f=(b.v[k]-a.v[k])*weight;
      impulse[i][k]+=f;impulse[j][k]-=f;
    }
  }
  rows.forEach((p,i)=>p.v.forEach((_,k)=>{
    p.v[k]+=impulse[i][k]/p.mass;p.x[k]+=dt*p.v[k];
  }));
  return dt;
}

// y=0에 원형 단면이 있는 직선 통로의 무중력 수송 대조다. 벽 충돌은 비교 대상에서 제외한다.
export function compareThroat(input,{width,capacity,until}){
  if(!input.length||!(width>0&&until>0&&Number.isFinite(until)))throw RangeError('통로 대조 조건 오류');
  if(input.length*8>capacity)return {reason:'capacity',passed:null};
  const d=input[0].d,units=total(input,p=>p.units);
  const run=uniform=>{
    const start=performance.now(),rows=structuredClone(input);
    let time=0,passedUnits=0,peak=rows.length,maxMomentumError=0,energyChange=0;
    function log(op){
      if(!op.ok)throw Error(op.reason);
      maxMomentumError=Math.max(maxMomentumError,op.momentumError);energyChange+=op.energyChange;
    }
    while(time<until-1e-12){
      for(let i=rows.length-1;i>=0;i--){
        const p=rows[i];
        if(p.parent==null&&(uniform||Math.abs(p.x[1])<=2*d))log(refine(rows,i,capacity));
      }
      peak=Math.max(peak,rows.length);
      const before=rows.map(p=>p.x[1]);
      const dt=advanceMixed(rows,Math.min(until-time,1/240));
      const merge=new Set();
      for(const [i,p] of rows.entries()){
        p.boundary=Math.abs(p.x[1])<=2.5*d;
        if(p.boundary&&2*Math.hypot(p.x[0],p.x[2])+p.d>width)return {reason:'wall'};
        const sign=Number(before[i]>=0)-Number(p.x[1]>=0);
        passedUnits+=sign*p.units;
        p.zone=p.x[1]>=0?1:2;
        if(!uniform&&!p.boundary&&p.parent!=null)merge.add(p.parent);
      }
      for(const id of merge){
        const op=coarsen(rows,id);
        if(op.ok)log(op);
      }
      time+=dt;
    }
    const retained=total(rows,p=>p.zone===1?p.units:0);
    return {retained,received:units-retained,passedUnits,peak,maxMomentumError,energyChange,ms:performance.now()-start};
  };
  const samples=[];
  for(let i=0;i<5;i++){
    const [a,b]=i%2?[run(false),run(true)]:[run(true),run(false)];
    if(a.reason||b.reason)return {reason:a.reason||b.reason,passed:null};
    const [fine,local]=i%2?[b,a]:[a,b];
    const diff=k=>Math.abs(fine[k]-local[k])/units;
    samples.push({fine,local,passedUnits:local.passedUnits,
      fluxError:diff('passedUnits'),retainedError:diff('retained'),receivedError:diff('received')});
  }
  const median=k=>samples.map(row=>row[k].ms).sort((a,b)=>a-b)[2];
  const accurate=samples.every(row=>Math.max(row.fluxError,row.retainedError,row.receivedError)<=.01);
  return {samples,accurate,faster:median('local')<median('fine'),localMs:median('local'),fineMs:median('fine')};
}

// 혼합 간격 연구 경로. 가장 작은 CFL로 동기화하고 전체 구간 승인 전에는 입력을 바꾸지 않는다.
export function advanceRefined(state,budgetUs,plan){
  const {width,capacity,split,walls=[],zone,merge=false,sound=12}=plan;
  const rows=structuredClone(state.rows),ops=[];
  const reject=reason=>({ok:false,reason});
  if(!rows.length||!Number.isSafeInteger(budgetUs)||budgetUs<1||!Number.isFinite(sound)||sound<=0)return reject('input');
  if(!(capacity>=rows.length))return reject('capacity');
  const volume=total(rows,p=>p.units),mass=total(rows,p=>p.mass);
  const momentum=()=>[0,1,2].map(k=>total(rows,p=>p.mass*p.v[k]));
  const initial=momentum();
  for(let i=rows.length-1;i>=0;i--){
    const p=rows[i];
    if(p.parent!=null||!split(p))continue;
    if(!(width>=2*p.d))return reject('resolution');
    const op=refine(rows,i,capacity);
    if(!op.ok)return op;
    ops.push(op);
  }
  for(const p of rows)for(const {start} of walls)
    if(wallDistance(start,...local(start,...p.x))<p.d*.5-1e-7)return reject('wall');
  const time=budgetUs*1e-6,external=[0,0,0],net={};
  let t=0,peak=0,steps=0;
  while(t<time-1e-12){
    let dt=time-t;
    const rho=rows.map(()=>kernel),edges=[];
    for(let i=0;i<rows.length;i++){
      const a=rows[i];
      dt=Math.min(dt,.25*a.d/(sound+Math.hypot(...a.v)));
      for(let j=0;j<i;j++){
        const b=rows[j],x=a.x.map((v,k)=>v-b.x[k]),r=Math.hypot(...x);
        if(r>=2*Math.max(a.d,b.d))continue;
        if(r<1e-10)return reject('coincident');
        const weight=(p,q)=>kernel*Math.max(0,1-(r/p.d)**2/4)**3*(q.d/p.d)**3;
        rho[i]+=weight(a,b);rho[j]+=weight(b,a);
        const gradient=d=>45/(Math.PI*32)*Math.max(0,1-.5*r/d)**2/d**4;
        edges.push({i,j,normal:x.map(v=>v/r),g:(gradient(a.d)+gradient(b.d))/2});
      }
    }
    if(!(dt>=1e-9&&++steps<=100000))return reject('timestep');
    const pressure=rows.map((p,i)=>{
      peak=Math.max(peak,rho[i]-1);
      const ref=p.mass/p.d**3;
      return (p.pressurePa??sound*sound*ref*Math.max(0,rho[i]-1))/(ref*rho[i])**2;
    });
    if(!(peak<=.02))return reject('compression');
    const impulses=rows.map(()=>[0,0,0]);
    for(const {i,j,normal,g} of edges){
      const impulse=rows[i].mass*rows[j].mass*dt*g*(pressure[i]+pressure[j]);
      for(let k=0;k<3;k++){
        impulses[i][k]+=normal[k]*impulse;
        impulses[j][k]-=normal[k]*impulse;
      }
    }
    const moving=walls.map(w=>({start:poseAt(w.start,w.end,t/time),end:poseAt(w.start,w.end,(t+dt)/time)}));
    for(const [i,p] of rows.entries()){
      p.v=p.v.map((v,k)=>v+impulses[i][k]/p.mass);
      if(!(Math.hypot(...p.v)*dt<=.25*p.d))return reject('cfl');
      const dest=p.x.map((v,k)=>v+dt*p.v[k]);
      p.boundary=false;
      for(const wall of moving){
        const hit=sweepInterval({a:p.x,b:dest,r:p.d*.5,dt},wall);
        if(hit.status==='unresolved')return reject('unresolved');
        if(hit.status==='penetration'){
          const f=hit.toi/dt,at=p.x.map((v,k)=>v+f*(dest[k]-v));
          const cup=poseAt(wall.start,wall.end,f),point=local(cup,...at);
          const back=world(wall.start,...point),front=world(wall.end,...point);
          const speed=Math.min(0,hit.normal.reduce((u,v,k)=>u+v*(p.v[k]-(front[k]-back[k])/dt),0));
          hit.normal.forEach((v,k)=>{
            p.v[k]-=v*speed;external[k]-=p.mass*v*speed;
            dest[k]=at[k]+p.v[k]*(dt-hit.toi);
          });
        }
        p.boundary||=wallDistance(wall.end,...local(wall.end,...dest))<2*p.d;
      }
      for(const wall of moving)if(sweepInterval({a:p.x,b:dest,r:p.d*.5,dt},wall).status!=='clear')return reject('collision');
      p.x=dest;
      if(zone){
        const next=zone(p,t+dt);
        if(next!==p.zone){
          net[p.zone]=(net[p.zone]||0)-p.units;
          net[next]=(net[next]||0)+p.units;
          p.zone=next;
        }
      }
    }
    t+=dt;
  }
  if(merge)for(const id of new Set(rows.map(p=>p.parent)))if(id!=null)ops.push(coarsen(rows,id));
  const volumeError=total(rows,p=>p.units)-volume;
  const momentumError=Math.hypot(...momentum().map((v,k)=>v-initial[k]-external[k]));
  if(volumeError||!(momentumError<=1e-5*mass))return reject('balance');
  state.rows=rows;state.time+=time;
  return {ok:true,ops,steps,volumeError,momentumError,external,net,peak};
}
