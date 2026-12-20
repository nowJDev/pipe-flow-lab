// 빈 용기에 실제 급수한 뒤 방향 있는 전체 조합에서 자동 이송과 복귀를 측정한다.
import {Worker,workerData,parentPort} from 'node:worker_threads';
import {availableParallelism} from 'node:os';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {allNames} from '../src/simulation/liquid/vessels.js';
import {planSelection} from '../src/simulation/liquid/gallery.js';
import {experiment,control,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';

function check(a,b){
  const cups=homes([a,b]),home={...cups[0]};
  const plan=planSelection({mode:'legacy',fill:0,device:'cpu'},cups);
  if(plan.kind!=='apply')throw Error(plan.reason);
  const {mm}=plan.effective;
  const s=experiment({cups,capacity:plan.capacity,d:mm/1000,fill:0,model:'pbf',mode:'legacy'});
  function advance(end,active=false){
    while(s.time<end-1e-9&&(!active||s.action)){
      if(!cpuAdvance(s,end-s.time))throw Error('시간 정지');
      measure(s);
    }
  }
  const begin=performance.now();
  control(s,{seq:1,inlet:{...inletFor(cups[0]),rate:50,pour:true}});
  advance(.02);
  const supplyMs=performance.now()-begin;
  control(s,{seq:2,inlet:{pour:false}});
  advance(.6);
  const before=totals(s);
  const request=performance.now();
  control(s,{seq:3,action:'transfer',id:0,requireContent:true});
  const started=!!s.action;
  advance(9.6,true);
  const duration=performance.now()-request;
  const t=totals(s),created=s.created*s.unit;
  const returned=!s.action&&!s.obstacle&&['x','y','z','rx','ry','a'].every(k=>Math.abs((home[k]||0)-(cups[0][k]||0))<1e-7);
  const sealed=a==='hourglass'||b==='hourglass';
  const through=a==='funnel';
  const drain=key=>t.flows[key+'.drain']?.positive??0;
  const same=x=>Math.abs(x-created)<1e-7;
  const supply=a==='hourglass'?before.a===0:through?same(drain('A')):same(before.a);
  const arrived=b==='funnel'?drain('B'):t.b;
  const safe=returned&&!t.leaks&&!t.residual&&created>0&&Math.abs(created+s.remainder-1)<1e-7&&
    Math.abs(s.requestedMl-1)<1e-7&&same(t.a+t.b+t.air+t.tray)&&before.b===0;
  const blocked=!started&&!!s.block&&!t.b&&!t.transfer;
  const status=!safe?'error':!supply?'supply':sealed||through?blocked?(sealed?'sealed':'drain'):'error':
    !started||s.block?'error':same(arrived)&&same(t.transfer)&&(b!=='funnel'||same(t.tray))?'full':arrived>0?'partial':'empty';
  return {a,b,mm,status,created,remainder:s.remainder,supplied:before.a,remaining:t.a,received:t.b,transfer:t.transfer,
    drainA:drain('A'),drainB:drain('B'),air:t.air,tray:t.tray,leaks:t.leaks,residual:t.residual,
    returned,started,block:s.block,seconds:s.time-.6,supplyMs,transferMs:started&&returned?duration:null};
}

if(workerData?.pairs){
  parentPort.on('message',([a,b])=>{
    try{parentPort.postMessage(check(a,b));}
    catch(e){parentPort.postMessage({a,b,status:'error',error:e.message});}
  });
}else{
  const names=Object.keys(allNames),pattern=new RegExp(process.argv[2]??'.*');
  const jobs=names.flatMap(a=>names.map(b=>[a,b])).filter(p=>pattern.test(p.join('/')));
  if(!jobs.length||names.length!==28)throw Error('검사 조합 오류');
  // 입자 수가 많은 좁은 통로부터 작업을 배분한다.
  const width=type=>planSelection({mode:'legacy',fill:0},homes([type,'glass'])).effective.mm;
  const order=new Map(names.map(name=>[name,width(name)]));
  const spacing=([a,b])=>Math.min(order.get(a),order.get(b));
  jobs.sort((a,b)=>spacing(a)-spacing(b));
  const count=jobs.length,counts={};
  async function work(){
    const worker=new Worker(new URL(import.meta.url),{workerData:{pairs:true}});
    try{
      while(jobs.length){
        const row=await new Promise((resolve,reject)=>{
          worker.once('error',reject);
          worker.once('message',data=>{worker.off('error',reject);resolve(data);});
          worker.postMessage(jobs.shift());
        });
        counts[row.status]=(counts[row.status]??0)+1;
        console.log(JSON.stringify(row));
      }
    }finally{await worker.terminate();}
  }
  await Promise.all(Array.from({length:Math.min(count,availableParallelism(),12)},work));
  console.error({count,counts});
  if(counts.error||counts.supply||counts.empty||counts.partial)process.exitCode=1;
}
