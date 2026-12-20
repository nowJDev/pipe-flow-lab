// 자동 이송 후보를 독립 상태에서 적분하고 실제 도착량과 복귀로 순위를 정한다.
import {cpuAdvance} from './engine.js';
import {measure,totals} from './inventory.js';
import {path,landing,routeOptions,adjustRoute} from './motion.js';
import {openings} from './ports.js';
import {sweepAudit} from './boundaries.js';
import {world} from './vessels.js';

const keys=['x','y','z','a','rx','ry'];
export function copyState(s){
  const {separated,wallCaches,volumeField,pool,cpuBackup,...state}=s;
  return structuredClone(state);
}
export function purposeFor(cups,initialMl){
  const [a,b]=cups.map(c=>c.type);
  const base={initialMl,targetMl:initialMl,purpose:'store',deadline:9};
  if(b==='funnel')return {...base,purpose:'through',entry:'B.rim',portId:'B.drain'};
  if(b==='pythagoras')return {...base,purpose:'siphon',entry:'B.rim',portId:'B.drain'};
  if(a==='wateringCan'||a==='teapot')return {...base,purpose:'discharge',
    ports:openings(cups[0]).filter(p=>p.id!=='rim').map(p=>'A.'+p.id)};
  if(a==='hourglass'||b==='hourglass')return {...base,purpose:'sealed'};
  return base;
}
export function assessPurpose(spec,events,t){
  const {purpose,targetMl,initialMl}=spec;
  const unknown=reason=>({purpose,usefulMl:null,efficiency:null,status:'unknown',reason});
  if(!(initialMl>0&&targetMl>0&&Number.isFinite(initialMl+targetMl)))return unknown('초기량 또는 목표량 없음');
  let usefulMl;
  if(purpose==='store')usefulMl=t.retainedMl??t.b;
  else if(purpose==='internal'||purpose==='sealed'){
    if(!Number.isFinite(t.zoneChange)||!t.zoneFlows||purpose==='sealed'&&t.gasConserved!==true)return unknown('구역 또는 기체 기록 부족');
    usefulMl=t.zoneChange;
  }else{
    if(!events?.length)return unknown('출구 사건 없음');
    if(purpose==='siphon'&&t.siphonVerified!==true)return unknown('사이펀 지속 및 단절 미확인');
    const entered=new Set(),passed=new Map(),ports=new Set(spec.ports??[spec.portId]);
    for(const e of [...events].sort((a,b)=>a.time-b.time)){
      const id=e.id;
      if(!Number.isInteger(id)||!Number.isFinite(e.time+e.signedMl))return unknown('사건 오류');
      if(t.initialIds&&!t.initialIds.has(id))continue;
      if(spec.entry===e.key){
        if(e.signedMl<0)entered.add(id);else entered.delete(id);
      }
      if(!ports.has(e.key)||spec.entry&&!entered.has(id))continue;
      if(e.signedMl>0)passed.set(id,e.signedMl);else passed.delete(id);
    }
    if(purpose==='discharge'&&!t.arrived)return unknown('도착 기록 없음');
    usefulMl=0;
    for(const [id,ml] of passed)if(purpose!=='discharge'||t.arrived.has(id))usefulMl+=ml;
  }
  if(!Number.isFinite(usefulMl)||usefulMl>initialMl+1e-7)return unknown('유효량 대조 불가');
  const result={purpose,usefulMl,efficiency:usefulMl/initialMl};
  if(t.continuous==null||t.residual==null||t.leaks==null||t.returned==null)
    return {...result,status:'unknown',reason:'충돌 또는 수지 검사 미완료'};
  const reason=!t.returned?'복귀 실패':!t.continuous?'충돌':t.leaks||t.residual?'수지 또는 누수':t.failure||
    (usefulMl+1e-8<targetMl?'목표량 미달':null);
  return {...result,status:reason?'fail':'pass',reason};
}
export function applyCorrection(s,current,proposal){
  if(!s.action||s.step!==current.step||s.action.replacedAt===s.step||
     s.action.planId!==current.planId||s.lastSeq!==current.throughSeq)return false;
  const delta=adjustRoute(current,proposal);
  if(!delta)return false;
  const [dx,dz]=delta;
  s.action.points=s.action.points.map(p=>({...p,x:p.x+dx,z:p.z+dz}));
  s.action.replacedAt=s.step;
  return true;
}
// 현재 승인 위치부터 두 경로의 남은 구간을 각각 적분한다. 후보가 폐기돼도 본 실험에는 쓰지 않는다.
function* reviewSteps(s,key){
  const action=s.action;
  if(!action?.review||action.reviewed||!action.home||s.n>160||action.from!==0)return;
  const events=(s.inv.portEvents??[]).slice(action.eventStart??0)
    .filter(e=>e.external&&e.signedMl>0&&e.key.startsWith('A.'));
  if(events.length<3)return;
  action.reviewed=true;
  const offsets=events.map(e=>landing(s.cups[1],e.position,e.velocity,s.g,s.d/2))
    .filter(h=>h&&!h.inside).map(h=>[h.offset[0],h.offset[2]]);
  const remaining=9-(s.time-action.start);
  if(!offsets.length||remaining<=0)return;
  const proposal={...key,remaining,offsets,clearance:s.d/2,returnTime:0,safe:true,improved:true};
  const baseline=copyState(s),adjusted=copyState(s);
  if(!applyCorrection(adjusted,key,proposal))return;
  function* forecast(run){
    const check=sweepAudit(),end=s.time+remaining;
    while(run.action&&end-run.time>=1e-6){
      const before=run.cups.map(c=>({...c}));
      if(!cpuAdvance(run,end-run.time))break;
      measure(run);check(before,run);
      yield;
      if(check.stats.penetrations||check.stats.unresolved||run.obstacle||run.inv.leaks)return null;
    }
    if(run.action||totals(run).residual||!keys.every(k=>Math.abs((run.cups[0][k]||0)-(action.home[k]||0))<1e-7))return null;
    return {received:totals(run).b,time:run.time-s.time};
  }
  try{
    const after=yield* forecast(adjusted);
    if(!after)return;
    const before=yield* forecast(baseline);
    if(!before)return;
    return {...proposal,returnTime:after.time,improved:after.received>before.received};
  }catch{return null;}
}
function reviewAction(s,key){
  const steps=reviewSteps(s,key);
  let out;
  do{out=steps.next();}while(!out.done);
  return out.value;
}
// 긴 예측 도중에도 중지·직접 조작 명령을 수신하고 승인된 본 실험을 보존한다.
export async function reviewLive(s,key,cancelled){
  const steps=reviewSteps(s,key);
  let start=performance.now();
  for(;;){
    if(cancelled())return null;
    const out=steps.next();
    if(out.done)return out.value;
    if(performance.now()-start>=12){
      await new Promise(resolve=>setTimeout(resolve,0));
      start=performance.now();
    }
  }
}
export function best(rows){
  return rows.filter(r=>r.passed).sort((a,b)=>b.receivedMl-a.receivedMl||a.trayMl-b.trayMl||
    a.time-b.time||a.id-b.id)[0]??null;
}
export function trial(s,action,until=9,audit=null){
  const start=s.time,home={...s.cups[0]},initialMl=totals(s).a;
  const spec=purposeFor(s.cups,initialMl),initialIds=new Set();
  for(let i=0;i<s.n;i++)if(s.inv.place[i]===1)initialIds.add(s.id[i]);
  const eventStart=s.inv.portEvents?.length??0;
  if(action){s.action=structuredClone(action);s.pour=false;}
  else path(s,0,true);
  let failure=null;
  try{
    while(s.action&&s.time-start<until-1e-6){
      const before=audit&&s.cups.map(c=>({...c}));
      if(!cpuAdvance(s,until-(s.time-start)))break;
      measure(s);
      if(audit)audit(before,s);
      if(s.action?.review){
        const key={jobId:s.jobId,epoch:s.epoch,planId:s.action.planId,step:s.step,throughSeq:s.lastSeq};
        const proposal=reviewAction(s,key);
        if(proposal)applyCorrection(s,key,proposal);
      }
      if(s.df?.failed)throw Error('DFSPH 미수렴');
    }
  }catch(e){failure=e.message;}
  const t=totals(s);
  const returned=keys.every(k=>Math.abs((s.cups[0][k]||0)-(home[k]||0))<1e-7);
  const reason=failure||s.block||(s.obstacle?'충돌':s.action?'시간 초과':!returned?'복귀 실패':
    t.leaks?'누수':t.residual?'수지 불일치':!t.b||!t.transfer?'전달 없음':null);
  const recorded=(s.inv.portEvents??[]).slice(eventStart);
  const arrived=new Set();
  for(let i=0;i<s.n;i++)if(s.inv.place[i]===2&&initialIds.has(s.id[i]))arrived.add(s.id[i]);
  const stats=audit?.stats;
  const continuous=!stats||stats.unresolved?null:stats.penetrations===0&&stats.target>0&&stats.checked===stats.target;
  const purpose=assessPurpose(spec,recorded,{...t,initialIds,arrived,retainedMl:arrived.size*s.unit,returned,continuous,
    failure:failure||s.block||(s.obstacle?'충돌':s.action?'시간 초과':null)});
  const events=recorded.filter(e=>e.external&&e.signedMl>0&&e.key.startsWith('A.'));
  const predictions=events.map(e=>({...e,hit:landing(s.cups[1],e.position,e.velocity,s.g,s.d/2)}));
  return {initialMl,purpose,passed:!reason,returned,time:s.time-start,steps:s.step,receivedMl:t.b,transferMl:t.transfer,
    netMl:t.transfer-t.returned,remainingMl:t.a,airMl:t.air,trayMl:t.tray,leaks:t.leaks,
    residual:t.residual,reason,predictions,ports:t.flows};
}

export function flightCost(target,origin,velocity,g,r){
  const hit=landing(target,origin,velocity,g,r);
  if(!hit)return null;
  const [x,,z]=hit.offset;
  return {port:hit.port,time:hit.time,x,z,cost:x*x+z*z};
}
export function agreeFlights(cpu,gpu){
  return cpu.length===gpu.length&&cpu.every((a,i)=>{
    const b=gpu[i];
    if(!a||!b)return a===b;
    return a.port===b.port&&['time','x','z','cost'].every(key=>Math.abs(a[key]-b[key])<=1e-6);
  });
}
export async function evaluatePlans(s,{device,signal,gpuBatch}={}){
  if(signal?.aborted)return {reason:'cancelled'};
  const input={cups:s.cups,targets:s.targets,time:s.time,d:s.d,unit:s.unit,inv:s.inv};
  path(input,0,true);
  if(!input.action)return {reason:'no-route'};
  const plans=[input.action],source=s.cups[0],target=s.cups[1];
  const options=[],origins=[],velocity=[.35,0,0];
  for(const out of openings(source))for(const yaw of [0,Math.PI])for(const tilt of [2.25,2.75]){
    const next=structuredClone(input.action),p=next.points.at(-1);
    p.a=tilt;p.ry=yaw;p.rx=out.normal[2]*.35;
    const origin=world(p,...out.center.map(v=>v*.001));
    next.speed=tilt>2.5?.75:1;next.duration=.55;
    options.push(next);origins.push(origin);
  }
  const cpu=origins.map(p=>flightCost(target,p,velocity,s.g,s.d/2));
  let scores=cpu,backend='cpu',fallback=null;
  if(device&&origins.length){
    try{
      const {scoreFlights}=await import('./gpu/transfer.js');
      const gpu=await scoreFlights(device,target,origins,velocity,s.g,signal,gpuBatch);
      if(agreeFlights(cpu,gpu)){scores=gpu;backend='gpu';}
      else fallback='낙하 비용 대조 불일치';
    }catch(error){fallback=error.message;}
  }
  if(signal?.aborted)return {reason:'cancelled'};
  for(const [i,hit] of scores.entries()){
    if(!hit||hit.cost>.04)continue;
    const p=options[i].points.at(-1);
    // 교점 판정은 장치에서 수행하고 재생 가능한 원래 강체 좌표계로 보정한다.
    p.x-=cpu[i].x;p.z-=cpu[i].z;
    plans.push(options[i]);
  }
  return {plans,scores,backend,fallback};
}
export async function search(s,{batch=1,onBatch,signal,device,gpuBatch,certify=false}={}){
  if(!Number.isInteger(batch)||batch<1)throw RangeError('후보 묶음 오류');
  const seq=s.lastSeq,step=s.step,cups=s.cups;
  const stale=()=>signal?.aborted||s.lastSeq!==seq||step!==s.step||cups!==s.cups;
  const {plans,reason,backend,fallback}=await evaluatePlans(s,{device,signal,gpuBatch});
  if(stale())return {reason:'cancelled'};
  if(reason)return {reason,rows:[]};
  if(certify)for(const r of routeOptions(s,s.cups[1]))if(!r.reason)plans.push(r.action);
  let gpuRows=[];
  if(device&&certify){
    const {simulatePlans}=await import('./gpu/transfer.js');
    try{gpuRows=await simulatePlans(device,s,plans,signal);}
    catch(error){if(stale())return {reason:'cancelled'};throw error;}
  }
  const rows=[];
  for(let id=0;id<plans.length;id++){
    if(stale())return {reason:'cancelled'};
    const run=copyState(s);
    if(!id||certify){
      run.recordPorts=true;
      measure(run);
    }
    if(certify)Object.assign(plans[id],{review:true,planId:id});
    const result=trial(run,plans[id],9,certify?sweepAudit():null);
    rows.push({id,...result,gpu:gpuRows[id]});
    if(!id&&result.receivedMl<result.initialMl){
      const exits=new Map();
      for(const {key,hit} of result.predictions){
        if(!hit||hit.inside)continue;
        if(!exits.has(key))exits.set(key,[]);
        exits.get(key).push(hit.offset);
      }
      for(const offsets of exits.values()){
        const adjusted=structuredClone(plans[0]);
        const median=k=>offsets.map(p=>p[k]).sort((a,b)=>a-b)[offsets.length>>1];
        const dx=median(0),dz=median(2);
        if(Math.hypot(dx,dz)>.16)continue;
        for(const p of adjusted.points.slice(1)){p.x-=dx;p.z-=dz;}
        plans.push(adjusted);
      }
    }
    if((id+1)%batch===0||id+1===plans.length){
      await onBatch?.(rows);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  if(stale())return {reason:'cancelled'};
  const selected=certify?rows.filter(r=>r.purpose.status!=='unknown'&&r.returned&&!r.residual&&!r.leaks&&
      (!r.reason||r.reason==='전달 없음')&&r.purpose.reason!=='충돌'&&r.purpose.usefulMl>0)
    .sort((a,b)=>b.purpose.usefulMl-a.purpose.usefulMl||a.trayMl-b.trayMl||a.time-b.time||a.id-b.id)[0]:best(rows);
  if(!selected)return {reason:'no-route',rows};
  const gpuChoice=gpuRows.filter(r=>r.backend==='gpu'&&!r.reason).sort((a,b)=>
    b.usefulMl-a.usefulMl||a.trayMl-b.trayMl||a.time-b.time||a.id-b.id)[0];
  const action=plans[selected.id];
  const replay=copyState(s);
  if(certify){replay.recordPorts=true;measure(replay);}
  const verified=trial(replay,action,9,certify?sweepAudit():null);
  const consistent=certify?verified.purpose.status===selected.purpose.status&&verified.purpose.usefulMl===selected.purpose.usefulMl&&
    verified.purpose.reason===selected.purpose.reason:verified.passed;
  return consistent&&!stale()?{action,rows,selected,verified,backend,fallback:gpuChoice&&gpuChoice.id!==selected.id?'GPU 선택 불일치 · CPU 결과 유지':fallback}:{reason:'rejected',rows};
}
