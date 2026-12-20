// 단상 유리컵·벌집 컵 시험에서 두 크기의 물 입자와 통과 이력을 동기화한다.
import {experiment,control,controlNotice,moving,snapshot} from './engine.js';
import {add,fields,stepMicros} from './particles.js';
import {emit} from './emitter.js';
import {advance} from './motion.js';
import {contains,wallDistance} from './boundaries.js';
import {drain,measure,totals} from './inventory.js';
import {local} from './vessels.js';
import {mixedPasses} from './mixed-pbf.js';

const unit=.015625;
const heldMl=s=>(s.carries?.[0]??0)+(s.carries?.[1]??0);
const attributes=[...fields,'phase','stream','id','child','parent','away'];
const XYZ=['x','y','z'],UVW=['u','v','w'];

function level(spec,units,fill){
  const capacity=Math.floor(spec.capacity/units);
  const a=experiment({...spec,capacity,d:units===1?.0025:.005,fill,mode:'realtime',recordPorts:true});
  a.child=new Uint8Array(capacity);a.parent=new Uint32Array(capacity);a.away=new Uint8Array(capacity);
  a.units=units;
  // 0.005³ 보간으로 생기는 미세한 부동소수점 오차를 피한다.
  a.inv.paths=new Map();
  a.unit=units*unit;measure(a);
  return a;
}
export function mixedExperiment(spec){
  if(spec.model!=='pbf'||(spec.fluid??'water')!=='water'||spec.cups.map(c=>c.type).sort().join('/')!=='glass/honeycomb')
    throw Error('혼합 간격은 유리컵과 벌집 컵의 단상 물 PBF 전용입니다.');
  if(!Number.isInteger(spec.capacity)||spec.capacity<8||Math.ceil(spec.fill/unit)>spec.capacity)
    throw RangeError('세밀 입자 예약 한도 초과');
  const firstFine=spec.cups[0].shape||spec.uniformFine;
  const coarse=level(spec,8,firstFine?0:spec.fill),fine=level(spec,1,firstFine?spec.fill:0);
  const initial=coarse.n*8+fine.n;
  if(initial>spec.capacity||initial!==Math.round(spec.fill/(firstFine?unit:8*unit))*(firstFine?1:8))
    throw RangeError('혼합 초기 입자 배치 한도 초과');
  const s={...spec,coarse,fine,levels:[coarse,fine],unit,d:.0025,initial,serial:coarse.n+fine.n,
    g:9.81,time:0,step:0,maxSpeed:0,created:0,drained:0,streamId:1,requestedMl:0,unsent:0,remainder:0,
    pour:false,lastSeq:0,targets:structuredClone(spec.cups),inv:{counts:[]},backend:'CPU',reason:'혼합 간격 시험 · 5 / 2.5 mm',
    material:coarse.material,shortfall:0,compression:0,mixedStats:{gpuPressure:0,gpuFamilies:0,gpuMerges:0,splits:0,merges:0,peak:0,revision:0,retries:0,energyChange:0,maxCompression:0}};
  updateCount(s);
  return s;
}
function updateCount(s){
  const {coarse,fine}=s;
  s.n=coarse.n+fine.n;
  Object.assign(s.mixedStats,{coarse:coarse.n,fine:fine.n,reservedUnits:coarse.n*8+fine.n,
    peak:Math.max(s.n,s.mixedStats.peak)});
  s.inv.counts=coarse.inv.counts.map((n,k)=>8*n+fine.inv.counts[k]);
}
function remove(a,i){
  a.inv.paths.delete(a.id[i]);
  for(const tracks of a.inv.tracks)tracks.delete(a.id[i]);
  const j=--a.n;
  if(i!==j){
    for(const key of attributes)a[key][i]=a[key][j];
    a.classes[i]=a.classes[j];if(a.marked)a.marked[i]=a.marked[j];
    a.inv.place[i]=a.inv.place[j];a.inv.origin[i]=a.inv.origin[j];
  }
  a.inv.place[j]=a.inv.origin[j]=0;
  a.classes.length=j;
}
function transfer(s,a,i,b,point,velocity,child=0){
  const j=add(b,...point,...velocity,a.phase[i]);
  b.oldX[j]=point[0];b.oldY[j]=point[1];b.oldZ[j]=point[2];
  b.id[j]=child?++s.serial:a.parent[i];
  b.parent[j]=child?a.id[i]:0;b.child[j]=child;b.away[j]=0;
  b.stream[j]=a.stream[i];
  const history=a.inv.paths.get(a.id[i]);
  if(history)b.inv.paths.set(b.id[j],structuredClone(history));
  const place=b.inv.place[j]=a.inv.place[i];
  b.inv.origin[j]=a.inv.origin[i];
  b.inv.counts[place]++;
  for(const [k,c] of s.cups.entries()){
    const item=a.inv.tracks[k].get(a.id[i]);
    if(!item)continue;
    b.inv.tracks[k].set(b.id[j],{...structuredClone(item),point:local(c,...point).map(x=>x*1000),position:point,time:s.time});
  }
}
function valid(s,point,r,place,skip){
  const [x,y,z]=point;
  if(y<r||Math.abs(x)>.28-r||Math.abs(z)>.18-r)return false;
  for(const [k,c] of s.cups.entries()){
    if(wallDistance(c,...local(c,...point))<r-1e-7||contains(c,...point)!==(place===k+1))return false;
  }
  const guide=s.action?.guide;
  if(guide&&y>=guide.y&&y<=guide.y+guide.height){
    const slope=(guide.top-guide.neck)/(guide.height-guide.stem);
    const dist=Math.abs(Math.hypot(x-guide.x,z-guide.z)-guide.neck-Math.max(0,y-guide.y-guide.stem)*slope);
    if(dist<r*Math.hypot(1,slope))return false;
  }
  for(const a of s.levels){
    const min2=.72*(a.d/2+r)**2;
    for(let i=0;i<a.n;i++)if(!skip.has(a.id[i])&&(a.x[i]-x)**2+(a.y[i]-y)**2+(a.z[i]-z)**2<min2)return false;
  }
  return true;
}
function stable(a,i){
  return !a.inv.tracks.some(map=>{
    const t=map.get(a.id[i]);
    return t?.pending?.size||t?.exitPending||t?.zone;
  });
}
export function splitFamily(s,i,save){
  const {coarse:a,fine:b}=s;
  if(i<0||i>=a.n||s.n+7>s.capacity||b.n+8>b.capacity||!stable(a,i)||s.serial>0xffffffff-8)return false;
  const points=[],velocity=UVW.map(k=>a[k][i]),skip=new Set([a.id[i]]);
  for(let j=0;j<8;j++){
    const point=XYZ.map((k,l)=>a[k][i]+(j&(1<<l)?1:-1)*a.d/4);
    if(!valid(s,point,b.d/2,a.inv.place[i],skip))return false;
    points.push(point);
  }
  save?.();
  // 대칭 위치와 동일 속도로 질량 중심과 처음 운동량을 보존한다.
  for(let j=0;j<8;j++)transfer(s,a,i,b,points[j],velocity,j+1);
  if(s.auditGpu){
    const slot=b.n-8,id=a.id[i];
    (s.pendingSplits??=[]).push({
      id,velocity,first:b.id[slot],point:XYZ.map(k=>a[k][i]),slot,revision:s.mixedStats.revision+1,
      children:points.map((_,k)=>{
        const j=slot+k;
        return {slot:j,id:b.id[j],index:b.child[j],parent:b.parent[j],
          point:XYZ.map(k=>b[k][j]),velocity:UVW.map(k=>b[k][j])};
      }),
    });
  }
  a.inv.counts[a.inv.place[i]]--;
  remove(a,i);
  s.mixedStats.splits++;s.mixedStats.revision++;
  updateCount(s);
  return true;
}
export function mergeFamily(s,id,save){
  const {fine:a,coarse:b}=s,group=[];
  if(!id||b.n>=b.capacity)return false;
  for(let j=0;j<a.n;j++)if(a.parent[j]===id)group.push(j);
  if(group.length!==8||group.some(i=>a.child[i]<1||a.child[i]>8)||new Set(group.map(i=>a.child[i])).size!==8)return false;
  const i=group[0];
  if(group.some(j=>a.inv.place[j]!==a.inv.place[i]||a.inv.origin[j]!==a.inv.origin[i]||
    a.phase[j]!==a.phase[i]||a.stream[j]!==a.stream[i]||!stable(a,j)))return false;
  const history=a.inv.paths.get(a.id[i])??[];
  if(group.some(j=>{
    const path=a.inv.paths.get(a.id[j])??[];
    return path.length!==history.length||path.some(([key,d],k)=>history[k][0]!==key||history[k][1]!==d);
  }))return false;
  const mean=key=>group.reduce((x,j)=>x+a[key][j]/8,0);
  const point=XYZ.map(mean),velocity=UVW.map(mean);
  const L=[0,0,0];
  let loss=0;
  for(const j of group){
    const x=XYZ.map((k,l)=>a[k][j]-point[l]),v=UVW.map((k,l)=>a[k][j]-velocity[l]);
    if(Math.hypot(...x)>b.d)return false;
    loss+=.5*(a.material.density*unit*1e-6)*Math.hypot(...v)**2;
    for(let k=0;k<3;k++)L[k]+=(x[(k+1)%3]*v[(k+2)%3]-x[(k+2)%3]*v[(k+1)%3])/8;
  }
  if(Math.hypot(...L)>1e-5*a.d||!valid(s,point,b.d/2,a.inv.place[i],new Set(group.map(j=>a.id[j]))))return false;
  save?.();
  if(s.auditGpu){
    const children=group.map(j=>({id:a.id[j],index:a.child[j],point:XYZ.map(k=>a[k][j]),velocity:UVW.map(k=>a[k][j])}));
    (s.pendingMerges??=[]).push({id,point,velocity,children,slot:b.n,revision:s.mixedStats.revision+1});
  }
  transfer(s,a,i,b,point,velocity);
  a.inv.counts[a.inv.place[i]]-=8;
  for(const j of group.reverse())remove(a,j);
  s.mixedStats.energyChange-=loss;
  s.mixedStats.merges++;s.mixedStats.revision++;
  updateCount(s);
  return true;
}
function clearance(c,g,X,Y,Z){
  const [x,y,z]=local(c,X,Y,Z),b=c.bounds;
  let dist=Math.max(b[0]-x,b[1]-y,b[2]-z,x-b[3],y-b[4],z-b[5]);
  if(g){
    const h=Y-g.y;
    dist=Math.min(dist,Math.max(-h,h-g.stem-.016,Math.hypot(X-g.x,Z-g.z)-.055));
  }
  return dist;
}
function adapt(s,dt,wall,save){
  const c=s.cups.find(c=>c.shape),g=s.action?.guide;
  const {coarse:a,fine:b}=s;
  const jet=s.pour?s.rate*1e-6/(Math.PI*.008**2):0;
  const travel=(Math.max(s.maxSpeed,jet)+wall)*dt+Math.abs(s.g)*dt*dt/2;
  // 보류 중인 가이드도 함께 고려한다. 새로 생길 물은 노즐 원판과 낙하 경로까지 본다.
  const gapAt=(x,y,z)=>{
    const gap=clearance(c,g,x,y,z);
    const pending=s.action?.pendingGuide;
    return pending?Math.min(gap,clearance(c,pending,x,y,z)):gap;
  };
  const fineInlet=s.pour&&(s.uniformFine||[s.height-.006,c.y+c.H,c.y].some(y=>
    y<=s.height&&gapAt(s.nozzle,y,s.nozzleZ??0)<=.045+.008+travel));
  const families=new Map(),away=new Map();
  for(let i=0;i<b.n;i++)if(b.parent[i]){
    const count=gapAt(b.x[i],b.y[i],b.z[i])>.055+travel?Math.min(b.away[i]+1,8):0;
    away.set(b.id[i],count);
    if(count===8)families.set(b.parent[i],(families.get(b.parent[i])??0)+1);
  }
  for(const [id,ready] of [...families].sort((x,y)=>x[0]-y[0]))if(ready===8)mergeFamily(s,id,save);
  const marked=[];
  a.marked??=new Uint8Array(a.capacity);a.marked.fill(0,0,a.n);
  for(let i=0;i<a.n;i++){
    const gap=gapAt(a.x[i],a.y[i],a.z[i]);
    if(gap<=.045+travel)marked.push({id:a.id[i],gap});
  }
  const slots=new Map();
  if(marked.length)for(let i=0;i<a.n;i++)slots.set(a.id[i],i);
  for(const {id,gap} of marked.sort((x,y)=>x.id-y.id)){
    const i=slots.get(id);
    if(splitFamily(s,i,save)){
      if(i<a.n)slots.set(a.id[i],i);
      continue;
    }
    a.marked[i]=1;
    if(gap<=travel+a.d/2)throw Error('세분화 공간 부족 · 균일 간격으로 다시 시작하세요.');
  }
  return {fineInlet,accept(){
    for(let i=0;i<b.n;i++)if(b.parent[i])b.away[i]=away.get(b.id[i])??0;
  }};
}
export function mixedControl(s,m){
  if(m.seq<=s.lastSeq)return;
  if(m.drain)for(const a of s.levels){
    let j=0;
    for(let i=0;i<a.n;i++)if(a.inv.place[i]===3)a.inv.paths.delete(a.id[i]);
    else{
      for(const k of ['parent','child','away'])a[k][j]=a[k][i];
      j++;
    }
    drain(a);
  }
  updateCount(s);
  control(s,{...m,drain:false,review:false});
  s.drained=s.coarse.drained*8+s.fine.drained;
}
export function mixedTotals(s){
  const out={zones:{},flows:{},expected:(s.initial+s.created)*unit};
  for(const a of s.levels){
    const t=totals(a);
    for(const key of ['air','a','b','tray','drained','transfer','returned','leaks','outA','inB','inA','outB'])
      out[key]=(out[key]??0)+(t[key]??0);
    for(const [key,value] of Object.entries(t.zones))out.zones[key]=(out.zones[key]??0)+value;
    for(const [key,row] of Object.entries(t.flows)){
      const f=out.flows[key]??={first:row.first};
      f.first=Math.min(f.first,row.first);
      for(const k of ['positive','negative','netMl','in','out','net'])f[k]=(f[k]??0)+(row[k]??0);
    }
  }
  out.residual=Math.abs(out.expected-out.a-out.b-out.air-out.tray-out.drained);
  out.error=out.expected?out.residual*100/out.expected:null;
  return out;
}
export function mixedSnapshot(s,buffer){
  if(s.pendingSplits?.length||s.pendingMerges?.length)throw Error('혼합 GPU 확인 대기 중');
  if(!buffer||buffer.byteLength<s.n*64)throw RangeError('혼합 표본 버퍼 부족');
  const target=new Uint32Array(buffer),sizes=new Float32Array(buffer);
  let k=0;
  for(const a of s.levels){
    const raw=new ArrayBuffer(a.n*48);
    snapshot(a,raw);
    const source=new Uint32Array(raw);
    for(let i=0;i<a.n;i++,k+=16){
      target.set(source.subarray(i*12,i*12+12),k);
      sizes[k+12]=a.d;target[k+13]=a.units;target[k+14]=a.child[i];target[k+15]=a.parent[i];
    }
  }
  const {n,d,step,time,cups,nozzle,height,pour,rate,maxSpeed,compression,created,initial,capacity,drained,
    remainder,block,obstacle,shortfall,lastSeq,unsent,backend,reason,model,material,streamId,nozzleZ,mixedStats}=s;
  return {buffer,layout:3,layoutRevision:mixedStats.revision,epoch:s.epoch??0,strideBytes:64,n,d,step,time,cups,nozzle,height,pour,rate,maxSpeed,compression,created,initial,
    capacity,drained,remainder,block:controlNotice(s),obstacle,shortfall,lastSeq,unsent,active:s.action?.from,backend,reason,model,material,
    streamId,nozzleZ,mixedStats,unit,totals:mixedTotals(s),guide:s.action?.guide,planId:s.action?.planId,
    supply:{dose:s.dose,heldMl:heldMl(s),createdMl:created*unit,remainderMl:remainder,unsentMl:unsent,requestedMl:s.requestedMl,block},
    moving:cups.map((_,i)=>moving(s,i))};
}
function inject(s,dt,fineInlet){
  if(!s.pour)return;
  const a=fineInlet?s.fine:s.coarse;
  const before=a.n;
  const limit=a.capacity;
  const remaining=s.capacity-s.coarse.n*8-s.fine.n;
  a.capacity=Math.min(limit,a.n+Math.floor(remaining/a.units));
  for(const key of ['rate','nozzle','nozzleZ','height','streamId','remainder','unsent','requestedMl','serial','pour','block','dose'])a[key]=s[key];
  try{emit(a,dt);}finally{a.capacity=limit;}
  for(const key of ['remainder','unsent','requestedMl','serial','pour','block','dose'])s[key]=a[key];
  for(let i=before;i<a.n;i++)a.parent[i]=a.child[i]=a.away[i]=0;
  s.created+=(a.n-before)*a.units;
  if(Math.abs(s.requestedMl-s.created*unit-s.remainder-s.unsent-heldMl(s))>1e-8)
    throw Error('혼합 급수 수지 불일치');
}
// 직전 승인 시각에서 입자 재배치를 끝내고 속도·자세·노즐 상태를 보관한다.
function backup(s){
  const keys=['n','time','step','maxSpeed','created','serial','cursor','remainder','requestedMl','unsent','pour','block','obstacle','blockedUntil','compression','dose'];
  const save=obj=>Object.fromEntries(keys.map(k=>[k,obj[k]]));
  const root=save(s),states=s.levels.map(save);
  const pose=structuredClone({cups:s.cups,targets:s.targets,action:s.action});
  for(const a of s.levels){
    const cache=a.history??={};
    for(const key of [...XYZ,...UVW]){
      const arr=cache[key]??=new Float32Array(a.capacity);
      arr.set(a[key].subarray(0,a.n));
    }
  }
  return ()=>{
    Object.assign(s,root,structuredClone(pose));
    for(const [k,a] of s.levels.entries()){
      Object.assign(a,states[k],{cups:s.cups,action:s.action});
      for(const key of [...XYZ,...UVW])a[key].set(a.history[key].subarray(0,a.n));
    }
  };
}
function loseDevice(s){
  s.epoch=(s.epoch??0)+1;
  s.auditGpu=false;
  s.reason='혼합 WebGPU 손실 · 같은 간격 CPU 복원';
  s.backend='CPU';
  // CPU가 독립적으로 전체 가족과 계보를 검증한 후보만 존재한다.
  s.pendingSplits=[];s.pendingMerges=[];
}
function* advancePasses(s,budget,probe,usePressure){
  if(budget<1e-6)return 0;
  // 실제로 변환할 첫 가족 직전에만 보관한다. 배열·통과 이력·세대가 따로 승인될 수 없다.
  let checkpoint;
  const save=()=>{checkpoint??=mixedCheckpoint(s);};
  try{return yield* advanceLayout(s,budget,probe,usePressure,save);}
  catch(e){
    if(checkpoint){
      const original=restoreMixed(checkpoint);
      for(const key of Object.keys(s))if(!(key in original))delete s[key];
      Object.assign(s,original);
    }
    throw e;
  }
}
function* advanceLayout(s,budget,probe,usePressure,save){
  const inMotion=s.action||s.cups.some((_,i)=>moving(s,i));
  const wall=inMotion?Math.max(.68,...s.cups.map(c=>.24+4.8*Math.hypot(c.R,c.R,c.H+c.base))):0;
  // 세분화 예정일 때 가장 작은 간격을 미리 적용한다.
  const hasFine=s.fine.n||s.uniformFine;
  const dtFor=d=>stepMicros({d,maxSpeed:s.maxSpeed,g:s.g,pour:s.pour,rate:s.rate},wall,budget)/1e6;
  let dt=dtFor(hasFine?.0025:.005);
  const layout=adapt(s,dt,wall,save);
  if(probe&&(s.pendingSplits?.length||s.pendingMerges?.length)){
    try{yield probe.check(s);}
    catch(e){
      if(!probe.lost)throw e;
      loseDevice(s);probe=null;
    }
  }
  if(s.fine.n||layout.fineInlet)dt=dtFor(.0025);
  const restore=backup(s);
  for(let attempt=0;attempt<=3;attempt++){
    try{
      advance(s,dt);
      for(const a of s.levels){a.cups=s.cups;a.action=s.action;}
      inject(s,dt,layout.fineInlet);
      yield* mixedPasses(s,dt,usePressure?probe:null);
      break;
    }catch(e){
      restore();
      if(probe?.lost){
        loseDevice(s);probe=null;
        attempt--;continue;
      }
      const us=Math.floor(dt*5e5);
      if(!e.retry||attempt===3||!us)throw e;
      s.mixedStats.retries++;dt=us/1e6;
    }
  }
  layout.accept();
  s.time=s.fine.time;s.step=s.fine.step;
  s.maxSpeed=Math.max(s.coarse.maxSpeed,s.fine.maxSpeed);
  s.compression=Math.max(s.coarse.compression,s.fine.compression);
  s.mixedStats.maxCompression=Math.max(s.mixedStats.maxCompression,s.compression);
  for(const a of s.levels)measure(a);
  updateCount(s);
  if(s.inv.counts.reduce((x,y)=>x+y,s.drained)!==s.initial+s.created)throw Error('혼합 수지 불일치');
  return dt;
}

export function mixedAdvance(s,budget=Infinity){
  return advancePasses(s,budget).next().value;
}
export async function mixedAdvanceGpu(s,budget,probe,usePressure=true){
  if(probe.lost){
    loseDevice(s);
    return mixedAdvance(s,budget);
  }
  const iterator=advancePasses(s,budget,probe,usePressure);
  let stage=iterator.next();
  while(!stage.done){
    let value;
    try{value=await stage.value;}
    catch(error){stage=iterator.throw(error);continue;}
    stage=iterator.next(value);
  }
  return stage.value;
}

// 이웃 목록·벽 거리 캐시는 좌표에서 재구축한다. 미승인 GPU 배치를 복구점에 넣지 않는다.
export function mixedCheckpoint(s){
  if(s.pendingSplits?.length||s.pendingMerges?.length)throw Error('혼합 GPU 확인 대기 중');
  const {coarse,fine,levels,...root}=s;
  const saved=levels.map(a=>({
    n:a.n,time:a.time,step:a.step,serial:a.serial,cursor:a.cursor,inv:a.inv,
    initial:a.initial,created:a.created,drained:a.drained,maxSpeed:a.maxSpeed,
    arrays:Object.fromEntries(attributes.map(key=>[key,a[key].subarray(0,a.n)])),
  }));
  return structuredClone({version:1,root,saved});
}
export function restoreMixed(input){
  const {version,root,saved}=structuredClone(input);
  if(version!==1||saved?.length!==2||!root?.mixedStats||root.pendingSplits?.length||root.pendingMerges?.length)
    throw Error('혼합 복구 형식 오류');
  const s=mixedExperiment({model:root.model,cups:root.cups,capacity:root.capacity,fill:0});
  Object.assign(s,root);
  const ids=new Set();
  for(const [k,a] of s.levels.entries()){
    const {arrays,...snapshot}=saved[k];
    if(!Number.isInteger(snapshot.n)||snapshot.n<0||snapshot.n>a.capacity||
       snapshot.time!==s.time||snapshot.step!==s.step)throw Error('혼합 복구 시각·용량 오류');
    Object.assign(a,snapshot,{cups:s.cups,action:s.action});
    for(const key of attributes){
      if(arrays[key]?.length!==a.n)throw Error('혼합 복구 배열 크기 오류');
      a[key].set(arrays[key]);
    }
    for(let i=0;i<a.n;i++){
      if(!a.id[i]||a.id[i]>s.serial||ids.has(a.id[i])||!Number.isFinite(a.x[i]+a.y[i]+a.z[i]+a.u[i]+a.v[i]+a.w[i]))
        throw Error('혼합 복구 ID 또는 물리량 오류');
      ids.add(a.id[i]);
    }
  }
  updateCount(s);
  const families=new Set();
  for(const a of s.levels)for(let i=0;i<a.n;i++){
    const parent=a.parent[i],child=a.child[i],key=parent*8+child;
    if(parent===0&&child===0)continue;
    if(a!==s.fine||!parent||parent>=a.id[i]||ids.has(parent)||child<1||child>8||families.has(key))
      throw Error('혼합 복구 계보 오류');
    families.add(key);
  }
  if(s.mixedStats.revision!==s.mixedStats.splits+s.mixedStats.merges)
    throw Error('혼합 복구 계보 버전 오류');
  if(s.initial+s.created-s.drained!==s.coarse.n*8+s.fine.n||mixedTotals(s).residual||
     !(Math.abs(s.requestedMl-s.created*unit-s.remainder-s.unsent-heldMl(s))<=1e-8))throw Error('혼합 복구 수지 오류');
  return s;
}
