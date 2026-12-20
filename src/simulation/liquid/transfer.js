// 자동 이송 후보를 독립 상태에서 적분하고 실제 도착량과 복귀로 순위를 정한다.
import {cpuAdvance} from './engine.js';
import {measure,totals} from './inventory.js';
import {path,landing} from './motion.js';
import {openings} from './ports.js';
import {world} from './vessels.js';

const keys=['x','y','z','a','rx','ry'];
function copyState(s){
  const {separated,wallCaches,volumeField,pool,cpuBackup,...state}=s;
  return structuredClone(state);
}
export function best(rows){
  return rows.filter(r=>r.passed).sort((a,b)=>b.receivedMl-a.receivedMl||a.trayMl-b.trayMl||
    a.time-b.time||a.id-b.id)[0]??null;
}
export function trial(s,action,until=9,audit=null){
  const start=s.time,home={...s.cups[0]},initialMl=totals(s).a;
  if(action){s.action=structuredClone(action);s.pour=false;}
  else path(s,0,true);
  let failure=null;
  try{
    while(s.action&&s.time-start<until-1e-6){
      const before=audit&&s.cups.map(c=>({...c}));
      if(!cpuAdvance(s,until-(s.time-start)))break;
      measure(s);
      if(audit)audit(before,s);
      if(s.df?.failed)throw Error('DFSPH 미수렴');
    }
  }catch(e){failure=e.message;}
  const t=totals(s);
  const returned=keys.every(k=>Math.abs((s.cups[0][k]||0)-(home[k]||0))<1e-7);
  const reason=failure||s.block||(s.obstacle?'충돌':s.action?'시간 초과':!returned?'복귀 실패':
    t.leaks?'누수':t.residual?'수지 불일치':!t.b||!t.transfer?'전달 없음':null);
  const events=(s.inv.portEvents??[]).filter(e=>e.external&&e.signedMl>0&&e.key.startsWith('A.'));
  const predictions=events.map(e=>({...e,hit:landing(s.cups[1],e.position,e.velocity,s.g,s.d/2)}));
  return {initialMl,passed:!reason,returned,time:s.time-start,steps:s.step,receivedMl:t.b,transferMl:t.transfer,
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
  const input={cups:s.cups,time:s.time};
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
export async function search(s,{batch=1,onBatch,signal,device,gpuBatch}={}){
  if(!Number.isInteger(batch)||batch<1)throw RangeError('후보 묶음 오류');
  const seq=s.lastSeq,step=s.step,cups=s.cups;
  const stale=()=>signal?.aborted||s.lastSeq!==seq||step!==s.step||cups!==s.cups;
  const {plans,reason,backend,fallback}=await evaluatePlans(s,{device,signal,gpuBatch});
  if(stale())return {reason:'cancelled'};
  if(reason)return {reason,rows:[]};
  const rows=[];
  for(let id=0;id<plans.length;id++){
    if(stale())return {reason:'cancelled'};
    const run=copyState(s);
    if(!id){
      run.recordPorts=true;
      measure(run);
    }
    const result=trial(run,plans[id]);
    rows.push({id,...result});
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
  const selected=best(rows);
  if(!selected)return {reason:'no-route',rows};
  const action=plans[selected.id];
  const verified=trial(copyState(s),action);
  return verified.passed&&!stale()?{action,rows,selected,verified,backend,fallback}:{reason:'rejected',rows};
}
