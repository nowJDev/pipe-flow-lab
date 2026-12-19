// 두 짧은 스텝과 긴 스텝을 전역 간격과 대조하고 승인한 경계 상호작용을 재생한다.
import {stepPBF} from '../pbf.js';
import {emit} from '../emitter.js';
import {pairs} from '../neighbors.js';
import {fields,stepMicros} from '../particles.js';
import {project,contains} from '../boundaries.js';

const velocities=['u','v','w'],phaseSpace=['x','y','z',...velocities];
const speed=(s,i)=>Math.hypot(s.u[i],s.v[i],s.w[i]);
const motion=['x','y','z','a','rx','ry'];
const dist2=(s,i,t,j)=>(s.x[i]-t.x[j])**2+(s.y[i]-t.y[j])**2+(s.z[i]-t.z[j])**2;
const maxSpeed=s=>{
  let v=0;
  for(let i=0;i<s.n;i++)v=Math.max(v,speed(s,i));
  return v;
};

export function momentumError(before,after){
  let norm=0;
  const delta=[0,0,0];
  for(let i=0;i<before.n;i++){
    norm+=speed(before,i);
    for(let k=0;k<3;k++){
      const name=velocities[k];
      delta[k]+=after[name][i]-before[name][i];
    }
  }
  return Math.hypot(...delta)/(norm||1);
}

export function partition(s,{h}){
  if(s.cups[0]?.type!=='glass'||s.cups.some(c=>c.shape))return {reason:'shape'};
  if(s.action||s.cups.some((c,i)=>c.a||c.rx||c.ry||c.u||c.v||c.w||c.spin?.some(v=>v)||
    motion.some(k=>(c[k]||0)!==(s.targets[i][k]||0))))return {reason:'motion'};
  if(!Number.isInteger(h)||h<1)return {reason:'budget'};
  const region=new Uint8Array(s.n),counts=new Uint32Array(s.n),list=pairs(s);
  const next=new Map(),fast=[];
  for(let k=0;k<list.count;k++){counts[list.a[k]]++;counts[list.b[k]]++;}
  const H=2*h/1e6;
  for(let i=0;i<s.n;i++){
    const prior=s.quiet?.get(s.id[i]);
    const v=speed(s,i);
    const acceleration=prior?Math.hypot(s.u[i]-prior.u,s.v[i]-prior.v,s.w[i]-prior.w)/Math.max(1e-6,s.time-prior.time):0;
    if(s.inv.place[i]===1&&counts[i]>=8&&s.rho[i]<1.0005&&!s.solid[i]&&
      (v+H*Math.max(Math.abs(s.g),acceleration))*H<=.25*s.d){
      next.set(s.id[i],{u:s.u[i],v:s.v[i],w:s.w[i],time:s.time});
      if(prior)region[i]=2;
    }
    if(!region[i])fast.push(i);
  }
  // 빠른 입자는 두 번 0.25d, 안정 입자는 한 번 0.25d까지 움직일 수 있다.
  const reach2=(2.75*s.d)**2;
  for(let i=0;i<s.n;i++)if(region[i]===2){
    for(const j of fast)if(dist2(s,i,s,j)<=reach2){region[i]=1;break;}
  }
  const reason=!region.includes(2)?'no-core':!fast.length?'uniform':null;
  return {reason,region,next};
}

// 작업본에는 원본 위치를 참조하는 벽 차폐 함수와 공간 격자를 공유하지 않는다.
function copy(s){
  const t={...s};
  for(const k of [...fields,'side'])if(s[k])t[k]=s[k].slice();
  for(const k of ['list','cells','head','next','separated','wallCaches','correctionPositions','pool'])delete t[k];
  return t;
}
function wouldEmit(s,h){
  return s.pour&&Math.round(s.remainder*1e9)+s.rate*2*h*1000>=Math.round(s.unit*1e9);
}
function adopt(s,t,record){
  for(const k of fields)s[k].set(t[k].subarray(0,s.n));
  for(const k of ['time','step','maxSpeed','compression','correction','remainder','requestedMl'])s[k]=t[k];
  if(s.side)s.side.set(t.side.subarray(0,s.n));
  s.interval=record;
}

function simulate(s,region,h,limit){
  if(wouldEmit(s,h))throw Error('구간 중 생성');
  const t=copy(s),dt=h/1e6;
  const impulses=new Float64Array(s.n*3),crossings=[],iterations=[];
  const slow=i=>region[i]===2;
  const nearWall=s.solid.slice(0,s.n);
  for(let stage=0;stage<3;stage++){
    const long=stage===2;
    if(long){
      for(let i=0;i<s.n;i++)if(slow(i)){
        for(const k of phaseSpace)t[k][i]=s[k][i];
        for(let k=0;k<3;k++)t[velocities[k]][i]+=impulses[3*i+k];
      }
      t.time=s.time;t.step=s.step+1;
    }
    const layer={
      frozen:i=>long&&!slow(i),
      interact(i,j,pass){
        if(long)return slow(i)&&slow(j);
        if(slow(i)&&slow(j))return false;
        if(slow(i)!==slow(j)){
          if(!region[i]||!region[j])throw Error('새 경계 쌍');
          if(crossings.length>=limit)throw Error('경계 기록 초과');
          crossings.push([stage,pass,s.id[i],s.id[j]]);
        }
        return true;
      },
      defer(i,a,b,c){
        if(long||!slow(i))return false;
        impulses[3*i]+=a;impulses[3*i+1]+=b;impulses[3*i+2]+=c;
        return true;
      },
    };
    if(!long)emit(t,dt);
    stepPBF(t,long?2*dt:dt,project,layer);
    iterations.push(t.correction.iterations);
    for(let i=0;i<s.n;i++){
      if(t.solid[i]&&(slow(i)||!nearWall[i]))throw Error('영역에 새 접촉');
      if(s.cups.some((c,k)=>contains(c,t.x[i],t.y[i],t.z[i])!==(s.inv.place[i]===k+1)))
        throw Error('용기 경계 통과');
      if(dist2(t,i,s,i)>(s.d*(slow(i)?.25:.5))**2)throw Error('영역 이동 한도 초과');
    }
  }
  return {t,log:{kind:'split',baseStep:s.step,baseTime:s.time,seq:s.lastSeq,h,H:2*h,
    ids:Array.from(s.id.subarray(0,s.n)),region:Array.from(region),crossings,iterations}};
}

export function replayInterval(s,record){
  if(record?.kind!=='split'||record.baseStep!==s.step||record.baseTime!==s.time||record.seq!==s.lastSeq||
    !Number.isInteger(record.h)||record.h<1||record.H!==2*record.h||
    record.region?.length!==s.n||!record.region.every(k=>[0,1,2].includes(k))||!Array.isArray(record.crossings))
    throw Error('구간 기록 누락');
  const {t,log}=simulate(s,record.region,record.h,record.crossings.length);
  for(const k of ['ids','region','crossings','iterations']){
    if(JSON.stringify(record[k])!==JSON.stringify(log[k]))throw Error('경계 재생 불일치');
  }
  adopt(s,t,record);
}

export function tryInterval(s,budget){
  const global=reason=>{s.interval={kind:'global',reason};return 0;};
  if(!s.n||s.adaptive===false)return global('disabled');
  const v=maxSpeed(s);
  const h=Math.min(stepMicros({...s,maxSpeed:v}),Math.floor(Math.min(budget,1/240)*5e5));
  const {region,next,reason}=partition(s,{h});
  s.quiet=next;
  if(reason)return global(reason);
  // 발생 시각 경계와 두 시간층을 동시에 넘지 않도록 생성이 예정된 구간은 전역 간격을 쓴다.
  if(wouldEmit(s,h))return global('birth');
  const dt=h/1e6,ref=copy(s);
  try{
    emit(ref,dt);stepPBF(ref,dt,project);
    if(stepMicros(ref)<h)return global('changed-speed');
    emit(ref,dt);stepPBF(ref,dt,project);
  }catch(e){
    if(e.retryPBF)return global('compression');
    throw e;
  }
  try{
    const {t,log}=simulate(s,region,h,s.recordLimit??s.n*96);
    if(t.compression>ref.compression+.005)throw Error('압축 증가');
    for(let i=0;i<s.n;i++){
      if(dist2(t,i,ref,i)>(.5*s.d)**2||!!t.solid[i]!==!!ref.solid[i])throw Error('접촉 또는 위치 차이');
    }
    log.error=momentumError(ref,t);
    if(log.error>1e-5)throw Error('운동량 오차');
    adopt(s,t,log);
  }catch(e){
    adopt(s,ref,{kind:'global',reason:e.message,h,H:2*h});
  }
  return 2*dt;
}
