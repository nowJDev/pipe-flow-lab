// 물리 스텝 경계에서만 입력을 적용하고 승인된 상태를 표본으로 내보낸다.
import {isTank,tank,stepTwo,summary,phaseStep} from './phases.js';
import {stepDF} from './dfsph.js';
import {measure,drain,totals} from './inventory.js';
import {materials} from './materials.js';
import {bounds} from './pose.js';
import {particles,timeStep,timedPBF,stepMicros,fields} from './particles.js';
import {fill,emit} from './emitter.js';
import {project,rimConflict} from './boundaries.js';
import {advance,path} from './motion.js';
import {tryInterval} from './gpu/multirate.js';
import {stepPBF} from './pbf.js';

export function experiment(spec){
  const s=Object.assign(particles(spec.capacity,spec.d),spec,{
    smooth:spec.smooth??.18,targets:structuredClone(spec.cups),remainder:0,created:0,drained:0,pour:false,lastSeq:0,
  });
  s.material=materials[spec.fluid??'water'];
  if(isTank(spec.model)){tank(s);return s;}
  if(s.cups.length)fill(s,spec.fill);
  else s.initial=0;
  measure(s);
  project(s);
  return s;
}
const emptyMessage=id=>(id?'B':'A')+' 용기가 비어 있습니다.';
export function control(s,m){
  if(s.box||m.seq<=s.lastSeq)return;
  s.lastSeq=m.seq;
  if(m.inlet||m.action)s.waitingCup=null;
  if(m.drain)drain(s);
  if(m.inlet&&!(s.action&&m.inlet.pour)){
    if(m.dose){
      const {id,cup,pl}=m.dose;
      if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(pl)||pl<=0||![0,1].includes(cup)||!m.inlet.pour)
        throw RangeError('정량 급수 요청 오류');
      if(id<=(s.doseId??0))return;
      s.doseId=id;
      s.dose={id,cup,pl,left:pl,step:s.step};
    }else if(m.inlet.pour===false&&s.dose?.left)s.dose={...s.dose,cancelled:true};
    else if(m.inlet.pour&&!s.pour)s.dose=null;
    const target=m.dose?.cup??m.targetCup;
    if(m.inlet.pour&&target!=null&&target!==s.inletCup){
      s.carries??=[0,0];
      if(s.inletCup!=null)s.carries[s.inletCup]=s.remainder;
      s.remainder=s.carries[target]??0;
      s.carries[target]=0;s.inletCup=target;
    }
    const {nozzle=s.nozzle,height=s.height,pour=s.pour}=m.inlet;
    if((m.inlet.nozzleZ??s.nozzleZ)!==s.nozzleZ||nozzle!==s.nozzle||height!==s.height||pour!==s.pour)s.streamId++;
    Object.assign(s,m.inlet,{block:''});
  }
  if(m.pose){if(s.action)s.targets=structuredClone(s.cups);s.action=null;s.targets[m.id]=m.pose;}
  if(m.action){
    if(m.action==='stop'){s.action=null;s.targets=structuredClone(s.cups);}
    else if(!s.action){
      if(m.action==='transfer'&&s.cups.some(c=>c.type==='hourglass')){
        s.block='닫힌 용기 · 내부 이동만 가능';
        return;
      }
      if(m.requireContent&&!s.inv.counts[m.id+1]){
        // 급수 중에는 첫 입자가 아직 공중에 있을 수 있다. 급수를 차단하는 오류와 구별한다.
        if(s.pour||s.inv.counts[0])s.waitingCup=m.id;
        else s.block=emptyMessage(m.id);
        return;
      }
      s.block='';
      path(s,m.id,m.action==='transfer');
      if(s.action){
        if(s.dose?.left&&!s.pour)s.dose={...s.dose,cancelled:true};
        Object.assign(s.action,{planId:m.seq,review:!!m.review,eventStart:s.inv.portEvents?.length??0});
        s.reviewNote=m.review?'이송 경로 관측 중':'';
        if(m.review){s.recordPorts=true;measure(s);}
      }
    }
  }
}
export function moving(s,i){
  return ['x','y','z','a','rx','ry'].some(k=>Math.abs((s.cups[i][k]||0)-(s.targets[i][k]||0))>1e-8);
}
export function controlNotice(s){
  return s.block||(s.waitingCup!=null&&!s.inv.counts[s.waitingCup+1]?emptyMessage(s.waitingCup):'');
}
export function prepare(s,factor=1,budget=Infinity,resident=false){
  if(s.box)return Math.min(budget,phaseStep(s));
  const movingCup=s.cups.some((_,i)=>moving(s,i));
  if(timedPBF(s)){
    let wall=0;
    // 상주 계산에서 호스트 배열은 복구점 기준이며 최신 최대 속력은 GPU가 제공한다.
    if(!resident){
      let max2=0;
      for(let i=0;i<s.n;i++)max2=Math.max(max2,s.u[i]**2+s.v[i]**2+s.w[i]**2);
      s.maxSpeed=Math.sqrt(max2);
    }
    if(movingCup||s.action)for(const c of s.cups){
      const b=bounds(c);
      const radius=Math.hypot(...b.slice(0,3).map((v,k)=>Math.max(Math.abs(v),Math.abs(b[k+3]))));
      // 중심 이동과 바닥 접촉을 위한 높이 보정, 회전 속도의 보수적 합.
      wall=Math.max(wall,.68,.24+2*2.4*radius);
    }
    const dt=stepMicros(s,wall,budget,factor)/1e6;
    if(dt){advance(s,dt);emit(s,dt);}
    return dt;
  }
  const jet=s.pour?s.rate*1e-6/(Math.PI*.008**2):0;
  const dt=factor*Math.min(budget,jet?.25*s.d/jet:Infinity,timeStep(s,movingCup||s.action ? .68:0),
    s.model==='dfsph'&&s.sigma>0?.2*Math.sqrt(s.material.density*s.d**3/s.sigma):Infinity,
    s.model==='dfsph'?.125*s.d*s.d*s.material.density/s.material.mu:Infinity);
  advance(s,dt);
  emit(s,dt);
  return dt;
}
export function cpuStep(s,dt){
  if(s.box)stepTwo(s,dt);
  else if(s.model==='dfsph')stepDF(s,dt,project);
  else stepPBF(s,dt,project);
}
// 정상 경로에서는 버퍼를 재사용한다. 실패한 준비 단계의 노즐·자세 변경까지 되돌린다.
function rollbackPoint(s){
  const saved={};
  for(const key of ['time','step','dose','n','serial','created','requestedMl','remainder','unsent','cursor','block',
    'maxSpeed','compression','correction','obstacle','blockedUntil','pour'])saved[key]=s[key];
  const poses=structuredClone({cups:s.cups,targets:s.targets,action:s.action});
  const arrays=s.cpuBackup??={};
  for(const name of fields){
    arrays[name]??=new Float32Array(s.capacity);
    arrays[name].set(s[name].subarray(0,s.n));
  }
  return ()=>{
    for(const a of [s.id,s.stream,s.phase,s.inv.place,s.inv.origin])a.fill(0,saved.n,s.n);
    for(const name of fields)s[name].fill(0,saved.n,s.n);
    s.classes.length=saved.n;
    Object.assign(s,saved,structuredClone(poses));
    for(const name of fields)s[name].set(arrays[name].subarray(0,s.n));
  };
}
export function cpuAdvance(s,budget=Infinity){
  if(!timedPBF(s)){
    const dt=prepare(s,1,budget);
    cpuStep(s,dt);return dt;
  }
  if(budget<1e-6)return 0;
  if(s.multirate){
    const span=tryInterval(s,budget);
    if(span)return span;
  }
  const restore=rollbackPoint(s);
  const before=s.action?s.cups.map(c=>({...c})):null;
  const attempts=before?7:3;
  for(let attempt=0;attempt<attempts;attempt++){
    try{
      const dt=prepare(s,2**-attempt,budget);
      if(!dt)throw RangeError('재시도 시간 간격이 1 µs 미만입니다.');
      cpuStep(s,dt);
      if(before&&rimConflict(before,s))throw Object.assign(Error('입술 접촉 구간 재계산 필요'),{retryPBF:true});
      if(s.correction)s.correction.retries=attempt;
      return dt;
    }catch(e){
      restore();
      if(!e.retryPBF||attempt===attempts-1)throw e;
    }
  }
}
export function snapshot(s,buffer){
  if(s.n&&buffer.byteLength<s.n*48)throw RangeError('표본 버퍼 부족');
  const out=new Float32Array(buffer),words=new Uint32Array(buffer),regions=new Map();
  for(let i=0;i<s.n;i++){
    const k=i*12;
    out[k]=s.x[i];out[k+1]=s.y[i];out[k+2]=s.z[i];
    out[k+3]=Math.sqrt(s.u[i]**2+s.v[i]**2+s.w[i]**2);out[k+4]=s.rho[i];out[k+5]=s.phase[i];
    out[k+6]=s.u[i];out[k+7]=s.v[i];out[k+8]=s.w[i];
    const place=s.inv?.place[i]||0;
    const zone=s.inv?.tracks[place-1]?.get(s.id[i])?.zone||'';
    const key=place+'/'+zone;
    if(!regions.has(key))regions.set(key,regions.size+1);
    words[k+9]=s.id[i];words[k+10]=(regions.get(key)<<2)|(s.classes[i]?.value??(s.stream[i]?1:2));
    words[k+11]=s.stream[i];
  }
  const {n,d,step,time,cups,nozzle,height,pour,rate,unit,maxSpeed,compression,created,initial,
    obstacle,shortfall,lastSeq,unsent,action,backend,reason,model}=s;
  const block=controlNotice(s);
  return {guide:action?.guide,reviewNote:s.reviewNote,nozzleZ:s.nozzleZ??0,streamId:s.streamId,planId:action?.planId,layout:2,strideBytes:48,multi:s.box?summary(s):null,gas:s.gas,cap:s.cap,df:s.df,totals:s.box?{}:totals(s),material:s.material,buffer,n,d,step,time,cups,nozzle,height,pour,rate,unit,maxSpeed,compression,created,initial,
    moving:s.box?[]:cups.map((_,i)=>moving(s,i)),
    supply:{dose:s.dose,heldMl:(s.carries?.[0]||0)+(s.carries?.[1]||0),createdMl:created*unit,remainderMl:s.remainder,unsentMl:unsent||0,requestedMl:s.requestedMl??0,block:s.block},block,obstacle,shortfall,lastSeq,unsent,active:action?.from,backend,reason,model};
}
