// 같은 두 용기와 물량으로 균일 세밀 PBF와 국소 분할의 복귀 시각·단면 수지를 대조한다.
import {pathToFileURL} from 'node:url';
import {homes} from '../src/simulation/liquid/controls.js';
import {mixedExperiment,mixedControl,mixedAdvance,mixedTotals} from '../src/simulation/liquid/mixed.js';
import {experiment,control,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {totals,measure} from '../src/simulation/liquid/inventory.js';
import {sweepAudit} from '../src/simulation/liquid/boundaries.js';
import {guideSweep} from '../src/simulation/liquid/cup-sweep.js';

export function difference(a,b){
  const ports={};
  for(const k of new Set([...Object.keys(a.flows),...Object.keys(b.flows)]))
    ports[k]=Math.abs((a.flows[k]?.netMl??0)-(b.flows[k]?.netMl??0));
  const A=Math.abs(a.a-b.a),B=Math.abs(a.b-b.b);
  return {A,B,ports,maxMl:Math.max(A,B,...Object.values(ports))};
}

function transfer(names,fill,kind,audit){
  const reference=kind==='reference',uniformFine=kind!=='mixed';
  const spec={cups:homes(names),model:'pbf',fill,uniformFine,capacity:20000};
  const state=reference?experiment({...spec,recordPorts:true,d:.0025,mode:'realtime'}):mixedExperiment(spec);
  const inspect=reference?totals:mixedTotals;
  const result={kind,uniformFine,ms:0,history:[],firstArrival:null};
  const sweep=audit?sweepAudit():null;
  const stats=state.mixedStats??{maxCompression:0};
  let auditMs=0;
  const start=performance.now();
  const us=()=>Math.round(state.time*1e6);
  function advanceTo(end,moving=false){
    while(us()<end&&(!moving||state.action)){
      const before=audit?state.cups.map(c=>({...c})):null;
      if(!(reference?cpuAdvance:mixedAdvance)(state,(end-us())/1e6))throw Error('시간 진행 실패');
      if(reference)measure(state);
      if(audit){
        const t=performance.now();
        for(const a of state.levels??[state]){
          sweep(before,a);
          const guide=state.action?.guide;
          if(guide)for(let i=0;i<a.n;i++){
            const status=guideSweep(guide,[a.oldX[i],a.oldY[i],a.oldZ[i]],[a.x[i],a.y[i],a.z[i]],a.d/2);
            if(status==='penetration')sweep.stats.penetrations++;
            if(status==='unresolved')sweep.stats.unresolved++;
          }
        }
        auditMs+=performance.now()-t;
      }
      stats.maxCompression=Math.max(stats.maxCompression,state.compression);
      stats.maxShift=Math.max(stats.maxShift??0,state.correction?.shift??0);
      if(state.inv.counts[2]&&result.firstArrival==null)result.firstArrival=state.time-.5;
    }
    if(!state.action&&moving)result.returnUs=us();
  }
  advanceTo(500000);
  if(Math.abs(state.initial*state.unit-fill)>1e-9)throw Error('초기량 불일치');
  (reference?control:mixedControl)(state,{seq:1,id:0,action:'transfer',requireContent:true});
  if(!state.action)throw Error('이송 시작 실패');
  for(let end=600000;state.action&&end<=9500000;end+=100000){
    advanceTo(end,true);
    const {a,b,tray,air}=inspect(state);
    result.history.push({us:us(),a,b,tray,air});
  }
  if(state.action||state.obstacle||state.block||!result.returnUs)throw Error('정상 복귀 실패');
  result.ms=performance.now()-start;
  return {result,finish(end){
    const t=performance.now();
    advanceTo(end);
    result.ms+=performance.now()-t;
    return {...result,ms:result.ms-auditMs,auditMs,audit:sweep?.stats,stats,finalUs:us(),totals:inspect(state)};
  }};
}
export function compare(names,fill,index,{independent=false,audit=false}={}){
  const order=independent?['mixed','uniform','reference']:['mixed','uniform'];
  if(index%2)order.reverse();
  const runs=order.map(kind=>transfer(names,fill,kind,audit));
  const end=Math.max(...runs.map(r=>r.result.returnUs))+500000;
  const results=runs.map(r=>r.finish(end));
  const [mixed,uniform,reference]=index%2?results.reverse():results;
  const delta=difference(mixed.totals,uniform.totals);
  const external=reference?difference(mixed.totals,reference.totals):null;
  const safe=results.every(r=>r.stats.maxCompression<=.02&&r.stats.maxShift<=.05&&!r.totals.leaks&&!r.totals.residual&&
    r.finalUs===end&&(!audit||r.audit.checked===r.audit.target&&!r.audit.penetrations&&!r.audit.unresolved));
  return {names,fill,index,order,mixed,uniform,reference,delta,external,safe,
    accurate:safe&&Math.max(delta.maxMl,external?.maxMl??0)<=.01*fill};
}
export function gradeDirection(records){
  const count=records.length,route=records[0]?.names.join('/'),reverse=route==='honeycomb/glass';
  const complete=count===5&&(reverse||route==='glass/honeycomb')&&records.every((r,i)=>
    r.index===i&&r.names.join('/')===route&&r.fill===20&&r.reference&&
    [r.mixed,r.uniform,r.reference].every(x=>x.ms>0&&Number.isFinite(x.ms)));
  const median=k=>records.map(r=>r[k]?.ms).sort((a,b)=>a-b)[Math.floor(count/2)];
  const speed=complete&&['uniform','reference'].every(k=>reverse?median('mixed')<=median(k):median('mixed')<median(k));
  const accurate=records.every(r=>r.accurate),split=records.every(r=>r.mixed.stats.splits>0);
  const passed=complete&&speed&&accurate&&(reverse||split);
  const audited=passed&&records.every(r=>[r.mixed,r.uniform,r.reference].every(x=>x.audit?.checked>0));
  return {count,route,complete,accurate,speed,split,passed,audited};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const count=process.argv.includes('--full')?5:1;
  const names=process.argv.includes('--reverse')?['honeycomb','glass']:['glass','honeycomb'];
  const fill=Number(process.argv.find(x=>x.startsWith('--ml='))?.slice(5)??20);
  const records=[];
  for(let index=0;index<count;index++){
    try{
      const row=compare(names,fill,index,{independent:count===5||process.argv.includes('--reference'),
        audit:process.argv.includes('--audit')});
      console.log(JSON.stringify(row));records.push(row);
    }catch(error){
      console.log(JSON.stringify({names,fill,index,error:error.message}));process.exitCode=1;break;
    }
  }
  if(records.length===count){
    const grade=gradeDirection(records);
    console.error(grade);
    if(!grade.accurate||count===5&&!grade.passed)process.exitCode=1;
  }
}
