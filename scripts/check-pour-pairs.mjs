// 빈 용기에 실제 급수한 뒤 방향 있는 전체 조합에서 자동 이송과 복귀를 측정한다.
import {Worker,workerData,parentPort} from 'node:worker_threads';
import {availableParallelism} from 'node:os';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {allNames} from '../src/simulation/liquid/vessels.js';
import {planSelection} from '../src/simulation/liquid/gallery.js';
import {experiment,control,controlNotice,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';

function check(a,b,from,ml){
  const source=from?'b':'a',target=from?'a':'b';
  const cups=homes(from?[b,a]:[a,b]),home={...cups[from]};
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
  control(s,{seq:1,inlet:{...inletFor(cups[from]),rate:50,pour:true}});
  advance(ml/50);
  const supplyMs=performance.now()-begin;
  control(s,{seq:2,inlet:{pour:false}});
  advance(.58+ml/50);
  const before=totals(s);
  const request=performance.now();
  control(s,{seq:3,action:'transfer',id:from,requireContent:true});
  const started=!!s.action;
  const beginTime=s.time;
  advance(beginTime+9,true);
  const duration=performance.now()-request;
  const seconds=s.time-beginTime;
  if(!s.action&&(totals(s).air||totals(s)[source]))advance(s.time+.5);
  const t=totals(s),created=s.created*s.unit;
  const returned=!s.action&&!s.obstacle&&['x','y','z','rx','ry','a'].every(k=>Math.abs((home[k]||0)-(cups[from][k]||0))<1e-7);
  const sealed=a==='hourglass'||b==='hourglass';
  const through=a==='funnel';
  const drain=key=>t.flows[key+'.drain']?.positive??0;
  const same=x=>Math.abs(x-created)<1e-7;
  const supply=a==='hourglass'?before[source]===0:through?same(drain(source.toUpperCase())):same(before[source]);
  const arrived=b==='funnel'?drain(target.toUpperCase()):t[target];
  // 같은 입자가 튀어서 출발 컵을 재방문할 수 있다. 도착 보유량과 순이송량을 독립 대조한다.
  const transfer=from?t.returned:t.transfer;
  const reverse=from?t.transfer:t.returned;
  const safe=returned&&!t.leaks&&!t.residual&&created>0&&Math.abs(created+s.remainder-ml)<1e-7&&
    Math.abs(s.requestedMl-ml)<1e-7&&same(t.a+t.b+t.air+t.tray)&&before[target]===0;
  const block=controlNotice(s);
  const blocked=!started&&!!block&&!t[target]&&!transfer&&!reverse;
  const status=!safe?'error':!supply?'supply':sealed||through?blocked?(sealed?'sealed':'drain'):'error':
    !started||block?'error':same(arrived)&&same(transfer-reverse)&&(b!=='funnel'||same(t.tray))?'full':arrived>0?'partial':'empty';
  return {a,b,from,ml,mm,status,created,remainder:s.remainder,supplied:before[source],remaining:t[source],received:t[target],transfer,reverse,
    drainA:drain('A'),drainB:drain('B'),air:t.air,tray:t.tray,leaks:t.leaks,residual:t.residual,
    returned,started,block,seconds,supplyMs,transferMs:started&&returned?duration:null};
}

if(workerData?.pairs){
  parentPort.on('message',([a,b,from,ml])=>{
    try{parentPort.postMessage(check(a,b,from,ml));}
    catch(e){parentPort.postMessage({a,b,from,ml,status:'error',error:e.message});}
  });
}else{
  const names=Object.keys(allNames),pattern=new RegExp(process.argv[2]??'.*');
  const amounts=(process.argv[3]??'1').split(',').map(Number);
  const directions=process.argv[4]??'forward';
  if(amounts.some(n=>!Number.isFinite(n)||n<.125)||!['forward','reverse','both'].includes(directions))
    throw Error('급수량(mL)과 방향(forward, reverse, both)을 확인하세요.');
  const workers=Number(process.argv[5]??12);
  if(!Number.isInteger(workers)||workers<1||workers>32)throw Error('동시 작업 수는 1~32로 지정하세요.');
  const ids=directions==='both'?[0,1]:[Number(directions==='reverse')];
  const jobs=[];
  for(const a of names)for(const b of names)if(pattern.test(a+'/'+b))
    for(const from of ids)for(const ml of amounts)jobs.push([a,b,from,ml]);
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
  await Promise.all(Array.from({length:Math.min(count,availableParallelism(),workers)},work));
  console.error({count,counts});
  if(counts.error||counts.supply||counts.empty||counts.partial)process.exitCode=1;
}
