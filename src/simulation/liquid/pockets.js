// 같은 상의 이웃 연결, 기체 포켓의 계보와 출구별 질량 교환을 추적한다.
import {local,vessel,world,radius} from './vessels.js';
import {model} from './geometry/compile.js';
import {add} from './particles.js';
import {track} from './ports.js';

export const pocketCases={
  bootUp:'부츠 · 앞코 위',bootSide:'부츠 · 앞코 옆',bootDown:'부츠 · 앞코 아래',
  hourglass:'모래시계 · 뒤집기',hourglassWide:'모래시계 · 넓은 목',
  dry:'피타고라스 · 마른 관',primed:'피타고라스 · 사전 충전',vented:'피타고라스 · 상부 통기',
  twin:'이중 격실 · 개방',twinClosed:'이중 격실 · 우측 밀폐',
};

export function pocketSpacing(key){
  if(key.startsWith('boot'))return 5;
  return key.startsWith('twin')?4:3;
}
export function openLog(){
  return {serial:0,previous:new Map(),ports:{},firstWater:null,firstGas:null,
    incomingGas:0,ventMassG:0,arrivals:[],peak:0,leaks:0,exchanges:[],cycles:[],lastSign:0};
}

// direction은 각 통과면의 법선 방향이 양수다. 상별 입자 질량은 g 단위다.
export function exchange(log,s,id,phase,direction,time,external,density=1){
  const entry=log.ports[id]??={out:[0,0],in:[0,0],first:time,last:time};
  const mass=s.unit*s.ref[phase]/1000;
  entry[direction>0?'out':'in'][phase]+=mass;
  entry.netMl??=[0,0];
  entry.netMl[phase]+=direction*s.unit/density;
  entry.events??=[];
  entry.events.push([time,phase,direction*s.unit/density]);
  entry.first=Math.min(entry.first,time);entry.last=Math.max(entry.last,time);
  if(s.siphon){
    if(id==='drain'&&!phase&&direction===1){
      if(time-log.lastDrain>=.05-1e-10)log.draining=null;
      log.lastDrain=time;
    }
    if(phase&&((id==='drain'||id==='vent')&&direction===-1||id==='intake'&&direction===1))
      log.lastEntry=time;
  }
  if(external&&phase)log.ventMassG-=direction*mass;
  if(!external||direction!==(phase?-1:1))return;
  s.flux[phase]++;
  if(phase){
    log.firstGas=Math.min(log.firstGas??Infinity,time);
    log.incomingGas+=s.unit/density;
  }else{
    log.firstWater=Math.min(log.firstWater??Infinity,time);
    log.arrivals.push(time);
  }
  if(direction!==log.lastSign){
    if(phase)log.cycles.push(time);
    log.lastSign=direction;
    log.exchanges.push({time,phase,id});
  }
}

// pairs는 벽에 가려진 쌍이 빠진 목록이다. 같은 기하로 세 가지 이웃 반경을 대조한다.
function groups(s,pair,range,water){
  const links=new Int32Array(s.n);
  for(let i=0;i<s.n;i++)links[i]=i;
  function root(i){
    while(links[i]!==i){links[i]=links[links[i]];i=links[i];}
    return i;
  }
  for(let k=0;k<pair.count;k++){
    const i=pair.a[k],j=pair.b[k];
    if(pair.r[k]>range||s.phase[i]!==s.phase[j]||(!s.phase[i]&&(!water||!water[i]||!water[j])))continue;
    const a=root(i),b=root(j);
    if(a!==b)links[a]=b;
  }
  for(let i=0;i<s.n;i++)links[i]=root(i);
  return links;
}

function exterior(s,i){
  if(s.sealed)return false;
  const {R,H}=s.box;
  return Math.max(Math.abs(s.x[i]),Math.abs(s.z[i]))>R-1.25*s.d||s.y[i]>H-1.25*s.d;
}
function candidates(s,pair,range){
  const labels=groups(s,pair,range,false),sizes=new Map(),outer=new Set();
  for(let i=0;i<s.n;i++)if(s.phase[i]){
    if(exterior(s,i))outer.add(labels[i]);
    if(s.inner[i])sizes.set(labels[i],(sizes.get(labels[i])||0)+1);
  }
  let count=0;
  for(const [id,n] of sizes)if(n>=8&&!outer.has(id))count++;
  return count;
}
function center(a){
  for(let k=0;k<3;k++)a.center[k]/=a.volume;
  a.pressure/=a.volume;
}

export function observe(log,s,pair){
  const labels=groups(s,pair,1.5,s.siphon);
  const gas=new Map(),next=new Map(),used=new Set();
  let outerVolume=0,outerSum=0;
  const inlets=new Set(),outlets=new Set();
  for(let i=0;i<s.n;i++){
    const label=labels[i];
    if(!s.phase[i]){
      if(s.siphon){
        if(s.siphon[i]===1)inlets.add(label);
        if(s.siphon[i]===2)outlets.add(label);
      }
      continue;
    }
    if(!gas.has(label))gas.set(label,{volume:0,pressure:0,center:[0,0],n:0,inside:0,outer:false,overlap:new Map()});
    const a=gas.get(label),dv=s.unit/s.rho[i];
    const p=s.sound*s.sound*s.ref[1]*(s.rho[i]-1);
    a.n++;a.inside+=s.inner[i];
    if(s.toe?.[i])a.toe=true;
    a.volume+=dv;a.pressure+=p*dv;
    a.center[0]+=s.x[i]*dv;a.center[1]+=s.y[i]*dv;a.center[2]+=s.z[i]*dv;
    if(exterior(s,i)){
      a.outer=true;outerVolume+=dv;outerSum+=p*dv;
    }
    const previous=log.previous.get(s.id[i]);
    if(previous)a.overlap.set(previous,(a.overlap.get(previous)||0)+1);
    next.set(s.id[i],a);
  }
  const external=outerVolume?outerSum/outerVolume:null;
  const components=[...gas.values()].sort((a,b)=>b.n-a.n);
  let count=0,volume=0,sum=0;
  const children=new Map();
  let merges=0,linked=0;
  const massPerParticle=s.unit*s.ref[1]/1000;
  for(const a of components){
    a.massG=a.n*massPerParticle;
    a.inheritedG={};
    if(a.overlap.size>1)merges++;
    for(const [parent,n] of a.overlap){
      children.set(parent,(children.get(parent)||0)+1);
      a.inheritedG[parent.id]=n*massPerParticle;
      linked+=n;
    }
    const parents=[...a.overlap].sort((a,b)=>b[1]-a[1]).map(([p])=>p);
    delete a.overlap;
    a.parents=parents.map(p=>p.id);
    const largest=parents.find(p=>!used.has(p.id));
    a.id=largest?.id??++log.serial;
    used.add(a.id);
    a.age=a.inside>=8&&!a.outer?(largest?.age||0)+1:0;
    center(a);
    const gamma=s.gasGamma??1,atmosphere=s.atmospherePa??101325;
    if(!(Number.isFinite(gamma)&&gamma>=1&&atmosphere>0))throw RangeError('기체 기준 상태 오류');
    a.absolutePa=atmosphere+a.pressure;
    const fixed=!a.outer&&parents.length===1&&!largest?.outer&&largest?.n===a.n&&
      a.inheritedG[largest.id]===a.massG;
    const reference=fixed?largest.reference:null;
    a.predictedPa=reference?reference.pressure*(reference.volume/a.volume)**gamma:null;
    a.reference=a.outer?null:reference??{volume:a.volume,pressure:a.absolutePa,massG:a.massG};
    a.ventedMassG=a.outer?a.massG-parents.reduce((sum,p)=>sum+(p.outer?a.inheritedG[p.id]:0),0):0;
    a.delta=external==null?null:a.pressure-external;
    if(a.age>=3){count++;volume+=a.volume;sum+=a.pressure*a.volume;}
  }
  if(components.some(a=>a.toe&&!a.outer&&a.age>=3))log.trappedToe=true;
  if(log.trappedToe&&components.some(a=>a.toe&&a.outer))log.toeOpen??=s.time;
  // 분열·합체 시 부모 ID를 쓰되, 물려받은 실제 입자 수로 질량을 대조한다.
  const splits=[...children.values()].filter(n=>n>1).length;
  const residual=log.observed?log.previous.size+next.size-2*linked:0;
  const gasBalance={massG:next.size*massPerParticle,residual,splits,merges};
  log.maxResidual=Math.max(log.maxResidual||0,residual);
  log.observed=true;
  log.previous=next;
  const sensitivity=[candidates(s,pair,1.25),components.filter(a=>a.age>0).length,candidates(s,pair,1.75)];
  return {gasBalance,count,volume,pressure:volume?sum/volume:null,external,components,sensitivity,
    column:s.siphon?[...inlets].some(id=>outlets.has(id)):null};
}

// 8개 모서리를 변환해 회전한 실제 외곽을 감싸는 시험 상자를 정한다.
function limits(c,bounds,transform){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let k=0;k<8;k++){
    const p=transform(c,bounds[k&1?3:0],bounds[k&2?4:1],bounds[k&4?5:2]);
    for(let j=0;j<3;j++){lo[j]=Math.min(lo[j],p[j]);hi[j]=Math.max(hi[j],p[j]);}
  }
  return {mid:lo.map((v,k)=>(v+hi[k])/2),width:lo.map((v,k)=>hi[k]-v),lo,hi};
}

// t=0에 회전·급수를 마친 실험이다. 같은 부츠의 초기 격자와 질량은 회전 방향에 독립적이다.
export function loadPocketCase(s){
  const {d,scenario:key}=s;
  if(!Object.hasOwn(pocketCases,key))throw Error('알 수 없는 기체 시험');
  const boot=key.startsWith('boot'),twin=key.startsWith('twin');
  s.sealed=key.startsWith('hourglass');
  const siphon=!boot&&!twin&&!s.sealed;
  const type=boot?'boot':siphon&&key!=='vented'?'pythagoras':key;
  const cup=vessel(type,0,0,0);
  cup.a=boot?(key==='bootUp'?-1:1)*Math.PI/3:s.sealed?Math.PI:0;
  if(key==='bootSide')cup.ry=Math.PI/2;
  const {mid,width}=limits(cup,cup.bounds,world);
  const R=d*Math.ceil(Math.max(width[0],width[2])/(2*d)+2);
  const H=d*Math.ceil(width[1]/d+5);
  cup.x=-mid[0];cup.y=H*.5-mid[1];cup.z=-mid[2];
  s.box={R,H};s.cups=[cup];
  const {lo,hi}=limits(cup,[-R,0,-R,R,H,R],local);
  const spec=model(type);
  const min=lo.map(v=>Math.floor(v/d)),max=hi.map(v=>Math.ceil(v/d));
  let highest=-Infinity;
  for(let j=min[1];j<max[1];j++)for(let i=min[0];i<max[0];i++)for(let k=min[2];k<max[2];k++){
    const x=(i+.5)*d,y=(j+.5)*d,z=(k+.5)*d;
    const [X,Y,Z]=world(cup,x,y,z);
    if(Math.abs(X)>R-d*.5+1e-8||Math.abs(Z)>R-d*.5+1e-8||Y<.5*d-1e-8||Y>H-.5*d+1e-8)continue;
    const a=1000*x,b=1000*y,h=1000*z;
    const region=spec.region(a,b,h);
    if((s.sealed&&!region)||spec.wall(a,b,h)<.5*d*1000-1e-6)continue;
    let filled;
    if(boot||s.sealed)filled=s.mass0[0]<Math.round((boot?150:54)/s.unit);
    else if(twin)filled=b<(a<0?56:16);
    else if(region==='tube')filled=key==='primed'||(key==='vented'&&b<65);
    else filled=b<62;
    const phase=+(!region||!filled);
    const id=add(s,X,Y,Z,0,0,0,phase);
    if(id<0)throw Error('기체 시험 상자 입자 한도 초과');
    s.inner[id]=+!!region;s.mass0[phase]++;
    if(!phase)highest=Math.max(highest,Y);
  }
  if(!s.mass0[0]||!s.mass0[1])throw Error('두 상의 입자가 필요합니다.');
  s.sound=Math.max(16,Math.sqrt(10*s.g*H*1000/s.ref[1]));
  if(siphon)s.siphon=new Uint8Array(s.n);
  for(let i=0;i<s.n;i++){
    const h=s.phase[i]?0:highest-s.y[i];
    s.rho[i]=1+s.g*h/(s.sound*s.sound);
  }
  s.initial=s.n;
}

function point(c,x,y,z){
  const p=local(c,x,y,z);
  p[0]*=1000;p[1]*=1000;p[2]*=1000;
  return p;
}
function zone(c,p){
  if(c.shape)return model(c.type).region(...p)||'outside';
  return p[1]>=0&&p[1]<1000*c.H&&Math.hypot(p[0],p[2])<=1000*radius(c,p[1]*.001)?'main':'outside';
}

export function startTracking(s){
  const c=s.cups[0],log=s.log=openLog();
  log.zones=new Array(s.n);log.pending=new Map();
  if(c.type==='boot')s.toe=new Uint8Array(s.n);
  log.faces=c.shape?model(c.type).ports:[{id:'mouth',center:[0,1000*c.H,0],normal:[0,1,0],
    from:'main',to:'outside',radius:c.profile.at(-1)[1]*1000}];
  for(let i=0;i<s.n;i++){
    const p=point(c,s.x[i],s.y[i],s.z[i]);
    log.zones[i]=zone(c,p);
    s.inner[i]=+(log.zones[i]!=='outside');
  }
}

// 계측용 가상 면의 양쪽 띠를 벗어났을 때 원래 교차 시각으로 확정한다.
export function trackFlux(s,dt){
  const c=s.cups[0],log=s.log,events=[];
  for(let i=0;i<s.n;i++){
    const p=point(c,s.x[i],s.y[i],s.z[i]),region=zone(c,p);
    const pending=log.pending.get(i);
    if(region===log.zones[i]&&!pending)continue;
    const item=pending||{point:point(c,s.oldX[i],s.oldY[i],s.oldZ[i]),time:s.time};
    const hits=track(item,log.faces,p,s.d*250,s.time+dt);
    for(const hit of hits)events.push({...hit,phase:s.phase[i],density:hit.density??s.rho[i]});
    if(item.pending)for(const hit of item.pending.values())hit.density??=s.rho[i];
    if(item.pending?.size){log.pending.set(i,item);continue;}
    if(!hits.length&&region!==log.zones[i])log.leaks++;
    log.pending.delete(i);
    log.zones[i]=region;s.inner[i]=+(region!=='outside');
  }
  events.sort((a,b)=>a.time-b.time);
  for(const {port,direction,time,phase,density} of events)exchange(log,s,port.id,phase,direction,time,port.to==='outside',density);
  if(log.arrivals.length)log.arrivals=log.arrivals.filter(t=>t>=s.time+dt-.25);
  const peak=log.arrivals.length*s.unit/.25;
  if(peak>log.peak){log.peak=peak;log.peakTime=s.time+dt;}
  for(const port of Object.values(log.ports)){
    const end=s.time+dt,span=Math.min(.25,end);
    port.events=port.events.filter(([t])=>t>end-.25);
    port.netRate=[0,0];
    for(const [,phase,volume] of port.events)port.netRate[phase]+=volume/span;
  }
}

export function readPockets(s,pair){
  const c=s.cups[0],log=s.log,sums=[0,0],volume=[0,0],levels=[0,0];
  let gauge=0,inside=0;
  for(let i=0;i<s.n;i++){
    if(!s.inner[i]){if(s.toe)s.toe[i]=0;if(s.siphon)s.siphon[i]=0;continue;}
    const [x,y]=point(c,s.x[i],s.y[i],s.z[i]);
    if(s.toe)s.toe[i]=+(x>35);
    if(s.siphon)s.siphon[i]=log.zones[i]==='tube'?(x<0&&y<8+2000*s.d?1:y< -15+2000*s.d?2:3):0;
    const k=x>0?1:0;
    if(s.phase[i]){
      const v=s.unit/s.rho[i],pressure=s.sound**2*s.ref[1]*(s.rho[i]-1);
      volume[k]+=v;sums[k]+=pressure*v;
      gauge+=pressure*v;inside+=v;
    }else levels[k]=Math.max(levels[k],y);
  }
  const state=observe(log,s,pair);
  if(s.siphon)siphonStatus(log,state.column,s.time,log.lastDrain);
  if(s.cups[0].type.startsWith('twin')){
    if(levels.every(h=>h>=24)&&Math.abs(levels[0]-levels[1])<2000*s.d)log.balanced??=s.time;
    else log.balanced=null;
    if(log.balanced!=null&&s.time-log.balanced>=1)log.equilibrium??=s.time;
  }
  log.sample={...state,gauge:inside?gauge/inside:null,levelDelta:levels[0]-levels[1],
    delta:volume.every(v=>v>0)?sums[0]/volume[0]-sums[1]/volume[1]:null};
}

const fmt=(value,digits=2)=>value==null?'미관측':value.toFixed(digits);
export function pocketSummary(s){
  const {ports,firstGas,firstWater,peak,leaks,sample,cycles,toeOpen,equilibrium,incomingGas}=s.log;
  const {count,pressure,volume,gauge,column,delta,sensitivity,components,...rest}=sample;
  const width=s.cups[0].shape?model(s.cups[0].type).width:2000*s.cups[0].profile.at(-1)[1];
  const cells=width/(1000*s.d);
  const parts=[
    (s.model==='neck'?'뒤집힌 병':pocketCases[s.scenario])+' · '+(s.ref[1]>1.21?'시험 기체':'공기 밀도'),
    cells.toFixed(1)+'간격 · '+(cells<4?'통로 해상도 부족':cells<8?'정성 관찰':'정량 미검증'),
    '포켓 '+count+'개 / '+fmt(volume)+' mL','연결 반경별 후보 '+sensitivity.join(' / '),
    '시험 기체압(실측 미검증) '+(gauge==null?'미관측':fmt(gauge)+' Pa'), '포켓 압력 '+(pressure==null?'미관측':fmt(pressure)+' Pa'),
  ];
  if(!s.sealed)parts.push('물 유출 '+fmt(s.flux[0]*s.unit,3)+' mL · 기체 유입(통과 밀도) '+fmt(incomingGas,3)+' mL',
    '첫 기체 유입 '+(firstGas==null?'미관측':fmt(firstGas,5)+' s'),'유출 최대 '+fmt(peak)+' mL/s (0.25 s 창)',
    '교대 '+Math.max(0,cycles.length-1)+'회 · 주기 미확정');
  if(s.toe)parts.push('발끝 포켓 개방 '+(toeOpen==null?'미관측':fmt(toeOpen,5)+' s'));
  if(s.siphon)parts.push('물기둥 '+(column?'연결':'단절'),'연속 유출 '+fmt(s.log.siphonFlow,4)+' s · 공기 유입 후 차단 '+fmt(s.log.siphonBreak,4)+' s');
  if(s.sealed){
    const a=ports.neck;
    parts.push('목 통과 물 '+fmt((a?.out[0]||0)+(a?.in[0]||0))+' g · 기체 '+fmt((a?.out[1]||0)+(a?.in[1]||0),4)+' g',
      '무교환 '+fmt(s.time-(a?.last||0),5)+' s');
  }
  if(s.cups[0].type.startsWith('twin'))parts.push('좌우 기압차 '+fmt(delta)+' Pa','수위 차 '+fmt(rest.levelDelta)+' mm',
    '평형 '+(equilibrium==null?'미관측':fmt(equilibrium,4)+' s'));
  for(const [id,p] of Object.entries(ports))if(p.netRate)
    parts.push(id+' 순유량(물/기체) '+p.netRate.map(v=>fmt(v,3)).join('/')+' mL/s');
  parts.push('기체 ID 수지 최대 '+s.log.maxResidual+'개 · 분열 '+rest.gasBalance.splits+' · 합체 '+rest.gasBalance.merges);
  parts.push('벽 누수 후보 '+leaks+'건');
  return {...rest,count,volume,pressure,gauge,delta,sensitivity,column,ports,leaks,peak,
    peakTime:s.log.peakTime??null,gasLag:s.log.peakTime==null||firstGas==null?null:s.log.peakTime-firstGas,
    maxResidual:s.log.maxResidual,siphonFlow:s.log.siphonFlow??null,siphonBreak:s.log.siphonBreak??null,
    firstGas,firstWater,incomingGas,ventMassG:s.log.ventMassG,toeOpen,equilibrium,cycles:Math.max(0,cycles.length-1),period:null,
    components:components.filter(a=>a.age>=3),details:parts.join(' · ')};
}

export function siphonStatus(log,column,time,drain){
  if(!column){
    log.connected=log.draining=null;
    if(log.siphonFlow!=null&&log.lastEntry>=log.siphonFlow&&time-Math.max(log.lastEntry,drain)>=.05-1e-10)
      log.siphonBreak??=time;
    return;
  }
  log.connected??=time;
  if(drain-log.previousDrain>=.05-1e-10)log.draining=null;
  log.previousDrain=drain;
  if(drain>=log.connected&&time-drain<.05-1e-10){
    log.draining??=drain;
    if(time-log.draining>=.25-1e-10)log.siphonFlow??=time;
  }else log.draining=null;
}

import {labelGas} from './gpu/gas.js';
// 대응이 일대일일 때만 동일한 기체 입자 집합, 질량과 대기 연결을 갖는다.
export function verifyGasLabels(s,pair,labels,converged){
  const cpu=groups(s,pair,1.5,false),parts=new Map(),reverse=new Map();
  const fail={agrees:false,components:[]};
  if(!converged||labels.length!==s.n)return fail;
  for(let i=0;i<s.n;i++)if(s.phase[i]){
    const k=labels[i],id=cpu[i];
    if(!Number.isInteger(k)||k<1||k>s.n||reverse.has(id)&&reverse.get(id)!==k)return fail;
    if(!parts.has(k))parts.set(k,{id,outer:false,massG:0,volume:0});
    const part=parts.get(k);
    if(part.id!==id||!(s.rho[i]>0))return fail;
    reverse.set(id,k);
    part.outer||=exterior(s,i);
    part.massG+=s.unit*s.ref[1]/1000;
    part.volume+=s.unit/s.rho[i];
  }
  return {agrees:true,components:[...parts.values()]};
}
export async function compareGasGPU(device,s,pair,signal){
  const step=s.step;
  const result=await labelGas(device,s,pair,signal);
  if(s.step!==step)throw Error('기체 시험 중 승인 스텝 변경');
  return {...verifyGasLabels(s,pair,result.labels,result.converged),passes:result.passes};
}

// 단위는 mL, g, g/s, m², Pa, N·s. 연결 변경 때 observe가 기준 상태와 계보를 다시 정한다.
export function stepPocketPressure(components,ports,dt,{atmosphere=101325,gamma=1}={}){
  const reject=reason=>({ok:false,reason});
  if(!(dt>0&&atmosphere>0&&gamma>=1&&Number.isFinite(dt+atmosphere+gamma)))return reject('parameters');
  const out=[],ids=new Set(components.map(c=>c.id)),seen=new Map(),mass=new Map();
  if(ids.size!==components.length)return reject('duplicate');
  let ventMassG=0;
  for(const port of ports){
    const {component,id,rateG}=port;
    if(!ids.has(component)||id==null||!Number.isFinite(rateG))return reject('port');
    if(seen.has(id)){
      const prev=seen.get(id);
      if(prev.rateG!==rateG||prev.component!==component)return reject('conflict');
      continue;
    }
    seen.set(id,port);
    const change=rateG*dt;
    mass.set(component,(mass.get(component)||0)+change);
    ventMassG+=change;
  }
  for(const c of components){
    const {volume,areaVector=[0,0,0]}=c;
    const change=mass.get(c.id)??0,massG=c.massG+change;
    if(c.converged===false||!(volume>0&&c.massG>0&&massG>0&&Number.isFinite(volume+massG)))return reject('state');
    const base=c.reference??{pressure:c.absolutePa??atmosphere,volume,massG:c.massG};
    if(!(base.pressure>0&&base.volume>0&&base.massG>0))return reject('reference');
    if(gamma!==1&&massG!==base.massG)return reject('temperature');
    const absolutePa=c.outer?atmosphere:base.pressure*(base.volume/volume)**gamma*(massG/base.massG);
    const impulse=areaVector.map(v=>v*(absolutePa-atmosphere)*dt);
    if(!(absolutePa>0&&Number.isFinite(absolutePa))||impulse.length!==3||!impulse.every(Number.isFinite))return reject('pressure');
    const reference=c.outer?null:change?{volume,massG,pressure:absolutePa}:base;
    out.push({...c,absolutePa,volume,massG,impulse,reference,ventMassG:change});
  }
  return {ok:true,components:out,ventMassG};
}

// 입자 재분류로 이월한 통기 질량은 다시 더하지 않는다. 계면의 기존 기체압을 대체한다.
export function couplePocketPressure(s,pair,dt){
  const ids=s.log.previous,components=s.log.sample.components;
  if(s.log.maxResidual||ids.size!==s.mass0[1])throw Error('기체 질량 이월 오류');
  const atmosphere=s.atmospherePa??101325;
  const input=components.map(c=>({...c,areaVector:[0,0,0]}));
  const index=new Map(input.map(c=>[c.id,c]));
  for(let k=0;k<pair.count;k++){
    const i=pair.a[k],j=pair.b[k];
    if(s.phase[i]===s.phase[j])continue;
    const gas=s.phase[i]?i:j,area=index.get(ids.get(s.id[gas]).id).areaVector;
    const f=(i===gas?1:-1)*2*s.d**2/(s.rho[i]*s.rho[j]);
    area[0]+=f*pair.gx[k];area[1]+=f*pair.gy[k];area[2]+=f*pair.gz[k];
  }
  const next=stepPocketPressure(input,[],dt,{atmosphere,gamma:s.gasGamma??1});
  if(!next.ok)throw Error('기체 압력 결합 실패 · '+next.reason);
  const pressures=new Map(next.components.map(c=>[c.id,c.absolutePa-atmosphere]));
  for(let i=0;i<s.n;i++)if(s.phase[i])s.p[i]=pressures.get(ids.get(s.id[i]).id);
  s.log.pressure=next;
}
