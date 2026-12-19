// 같은 초기 입자와 시간 간격으로 두 장치의 재고·계산 비용을 비교한다.
import {experiment,prepare,cpuStep} from '../engine.js';
import {measure} from '../inventory.js';

export const eligible=r=>r.delta<=1&&r.cost>0&&r.cost<r.cpu&&r.p95<=33.3&&r.ratio>=.9;
const rank=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];

// 동일한 모의 시간과 급수 명령으로 양쪽 경로의 실제 처리량을 잰다.
export async function profile(seed,state,advance,complete,full){
  const trial=experiment(structuredClone(seed)),cpu=[],cost=[],frames=[];
  let delta=0,valid=true,interval=0;
  const runs=full?5:3;
  const batch=full?24:5;
  for(let k=0;k<=runs;k++){
    const supply=k>0;
    state.pour=trial.pour=supply;
    const start=state.time;
    let a=0,b=0;
    for(let j=0;j<batch;j++){
      let t=performance.now();
      const budget=Math.min(1/240,.25*state.d/Math.max(.001,trial.maxSpeed,state.maxSpeed));
      const dt=prepare(trial,1,budget);
      cpuStep(trial,dt);measure(trial);
      a+=performance.now()-t;
      t=performance.now();
      const n=state.n;
      const span=prepare(state,1,dt);
      await advance(span,n);
      b+=performance.now()-t;
      delta=Math.max(delta,...trial.inv.counts.map((count,i)=>Math.abs(count-state.inv.counts[i])));
      valid&&=Math.abs(span-dt)<1e-9&&state.created===trial.created&&state.n===trial.n&&
        !trial.inv.leaks&&!state.inv.leaks&&(!state.n||Number.isFinite(state.compression)&&state.compression<.5);
    }
    const t=performance.now();
    await complete();
    b+=performance.now()-t;
    if(k){
      interval=state.time-start;
      cpu.push(a/interval);cost.push(b/interval);frames.push(b);
    }
  }
  const median=rank(cost,.5);
  return {cpu:rank(cpu,.5),cost:median,ratio:1000/Math.max(.001,median),valid,births:state.created,
    delta,p95:rank(frames,.95),frames:batch*runs,date:Date.now()};
}
export function probe(s,gpu,seed,full){
  return profile(seed,s,gpu.step,()=>{gpu.draw();return gpu.complete();},full);
}
