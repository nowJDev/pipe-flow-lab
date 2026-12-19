// 같은 초기 입자와 시간 간격으로 두 장치의 재고·계산 비용을 비교한다.
import {experiment,prepare,cpuStep} from '../engine.js';
import {measure} from '../inventory.js';

export const eligible=r=>r.delta<=1&&r.cost>0&&r.cost<r.cpu&&r.p95<=33.3&&r.ratio>=.9;
const rank=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];

export async function probe(s,gpu,seed,full){
  const trial=experiment(structuredClone(seed)),cpu=[],cost=[];
  let delta=0;
  for(let i=0;i<6;i++){
    const dt=prepare(trial);
    let t=performance.now();
    cpuStep(trial,dt);measure(trial);
    if(i)cpu.push(performance.now()-t);
    t=performance.now();
    await gpu.step(dt,s.n);
    if(i)cost.push(performance.now()-t);
    delta=Math.max(delta,...trial.inv.counts.map((n,k)=>Math.abs(n-s.inv.counts[k])));
  }
  const frameTimes=[],ratios=[];
  for(let i=0;i<(full?5:1);i++){
    const start=s.time,t0=performance.now();
    for(let j=0;j<(full?120:8);j++){
      const t=performance.now();
      await gpu.step(prepare(s),s.n);
      gpu.draw();
      await gpu.complete();
      frameTimes.push(performance.now()-t);
    }
    ratios.push((s.time-start)*1000/Math.max(.001,performance.now()-t0));
  }
  return {cpu:rank(cpu,.5),cost:rank(cost,.5),delta,p95:rank(frameTimes,.95),ratio:rank(ratios,.5),frames:frameTimes.length,date:Date.now()};
}
