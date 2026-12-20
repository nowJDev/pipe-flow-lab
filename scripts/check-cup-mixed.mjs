// 같은 두 용기와 물량으로 균일 세밀 PBF와 국소 분할의 복귀 시각·단면 수지를 대조한다.
import {pathToFileURL} from 'node:url';
import {homes} from '../src/simulation/liquid/controls.js';
import {mixedExperiment,mixedControl,mixedAdvance,mixedTotals} from '../src/simulation/liquid/mixed.js';

export function difference(a,b){
  const ports={};
  for(const k of new Set([...Object.keys(a.flows),...Object.keys(b.flows)]))
    ports[k]=Math.abs((a.flows[k]?.netMl??0)-(b.flows[k]?.netMl??0));
  const A=Math.abs(a.a-b.a),B=Math.abs(a.b-b.b);
  return {A,B,ports,maxMl:Math.max(A,B,...Object.values(ports))};
}

function transfer(names,fill,uniformFine){
  const state=mixedExperiment({cups:homes(names),model:'pbf',fill,uniformFine,capacity:20000});
  const result={uniformFine,ms:0,history:[],firstArrival:null};
  const start=performance.now();
  const us=()=>Math.round(state.time*1e6);
  function advanceTo(end,moving=false){
    while(us()<end&&(!moving||state.action)){
      if(!mixedAdvance(state,(end-us())/1e6))throw Error('시간 진행 실패');
      if(state.inv.counts[2]&&result.firstArrival==null)result.firstArrival=state.time-.5;
    }
    if(!state.action&&moving)result.returnUs=us();
  }
  advanceTo(500000);
  if(state.initial*state.unit!==fill)throw Error('초기량 불일치');
  mixedControl(state,{seq:1,id:0,action:'transfer',requireContent:true});
  if(!state.action)throw Error('이송 시작 실패');
  for(let end=600000;state.action&&end<=9500000;end+=100000){
    advanceTo(end,true);
    const {a,b,tray,air}=mixedTotals(state);
    result.history.push({us:us(),a,b,tray,air});
  }
  if(state.action||state.obstacle||state.block||!result.returnUs)throw Error('정상 복귀 실패');
  result.ms=performance.now()-start;
  return {result,finish(end){
    const t=performance.now();
    advanceTo(end);
    result.ms+=performance.now()-t;
    return {...result,stats:state.mixedStats,finalUs:us(),totals:mixedTotals(state)};
  }};
}
export function compare(names,fill,index){
  const order=index%2?[true,false]:[false,true];
  const runs=order.map(fine=>transfer(names,fill,fine));
  const end=Math.max(...runs.map(r=>r.result.returnUs))+500000;
  const results=runs.map(r=>r.finish(end));
  const [mixed,uniform]=index%2?results.reverse():results;
  const delta=difference(mixed.totals,uniform.totals);
  const safe=results.every(r=>r.stats.maxCompression<=.02&&!r.totals.leaks&&!r.totals.residual&&r.finalUs===end);
  return {names,fill,index,order,mixed,uniform,delta,safe,accurate:safe&&delta.maxMl<=.01*fill};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const count=process.argv.includes('--full')?5:1;
  const names=process.argv.includes('--reverse')?['honeycomb','glass']:['glass','honeycomb'];
  const fill=Number(process.argv.find(x=>x.startsWith('--ml='))?.slice(5)??20);
  const records=[];
  for(let index=0;index<count;index++){
    try{
      const row=compare(names,fill,index);
      console.log(JSON.stringify(row));records.push(row);
    }catch(error){
      console.log(JSON.stringify({names,fill,index,error:error.message}));process.exitCode=1;break;
    }
  }
  if(records.length===count){
    const median=k=>records.map(r=>r[k].ms).sort((a,b)=>a-b)[Math.floor(count/2)];
    const faster=median('mixed')<median('uniform');
    const accurate=records.every(r=>r.accurate),split=records.every(r=>r.mixed.stats.splits>0);
    console.error({count,accurate,faster,split,certified:false});
    if(!accurate||count===5&&(!faster||!split))process.exitCode=1;
  }
}
