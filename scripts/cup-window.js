// Chrome Worker에서 장치 자동 선택과 화면 비용을 분리해 CPU 물리 처리량을 측정한다.
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {planSelection} from '../src/simulation/liquid/gallery.js';
import {experiment,control,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';

export function windowCase(a,b,supplyMs=3000,transferMs=6000,now=()=>performance.now()){
  const special=a==='funnel'||a==='hourglass'||b==='hourglass';
  function create(fill){
    const cups=homes([a,b]),plan=planSelection({mode:'legacy',device:'cpu',fill},cups);
    if(plan.kind!=='apply')return null;
    return experiment({cups,model:'pbf',mode:'legacy',capacity:plan.capacity,d:plan.effective.mm/1000,fill});
  }
  function step(s,budget){
    if(!(cpuAdvance(s,budget)>0))throw Error('물리 시간 정지');
    measure(s);
  }
  const inlet=s=>control(s,{seq:1,inlet:{...inletFor(s.cups[0]),rate:50,pour:true}});
  // 처리량은 같은 시간창에서 끝난 스텝만 센다. 1배속 상한과 화면 대기 없이 계산한다.
  const s=create(0);
  inlet(s);
  let start=now(),vol=0,seconds=0;
  while(s.pour&&now()-start<supplyMs){
    step(s,1/240);
    if(now()-start<=supplyMs){vol=s.created*s.unit;seconds=s.time;}
  }
  const supplyWall=now()-start,water=totals(s);
  const t=special?create(0):create(20)??create(10)??create(1);
  if(!t)throw Error('초기 배치 불가');
  if(special){
    inlet(t);
    while(t.time<.02-1e-9)step(t,.02-t.time);
    control(t,{seq:2,inlet:{pour:false}});
    while(t.time<.6-1e-9)step(t,.6-t.time);
  }
  const initial=totals(t).a,begin=t.time;
  start=now();
  control(t,{seq:3,action:'transfer',id:0,requireContent:true});
  const started=!!t.action;
  let elapsed=started?0:null,completed=false;
  while(t.action&&now()-start<transferMs&&t.time<begin+9-1e-9){
    step(t,Math.min(1/240,begin+9-t.time));
    if(now()-start<=transferMs){
      elapsed=t.time-begin;completed=!t.action&&!t.obstacle;
    }
  }
  const wall=now()-start,end=totals(t);
  return {a,b,mm:s.d*1000,ml:vol,supplyMs:supplyWall,supplySim:seconds,supplyBlock:s.block||'',
    initial,started,elapsed,transferMs:started?wall:null,completed,block:t.block||'',
    received:end.b,remaining:end.a,tray:end.tray,air:end.air,leaks:end.leaks+water.leaks,residual:end.residual+water.residual};
}
