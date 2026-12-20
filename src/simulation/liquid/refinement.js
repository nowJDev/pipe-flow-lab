// 좁은 통로의 연구용 혼합 간격 입자를 독립적으로 분할하고 보존량을 대조한다.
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
  const index=rows.indexOf(old[0]);
  for(const p of old)rows.splice(rows.indexOf(p),1);
  rows.splice(index,0,...next);
  return {ok:true,volumeError,momentumError,energyChange:energy(next)-energy(old)};
}
export function refine(rows,index,capacity){
  const p=rows[index];
  if(rows.length+7>capacity)return {ok:false,reason:'capacity'};
  if(!p||p.parent!=null)return {ok:false,reason:'parent'};
  const children=Array.from({length:8},(_,i)=>({
    ...p,id:p.id+'/'+i,parent:p.id,units:1,d:p.d/2,mass:p.mass/8,v:[...p.v],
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
