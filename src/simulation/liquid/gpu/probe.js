// 같은 초기 입자와 시간 간격으로 두 장치의 재고·계산 비용을 비교한다.
import {experiment,prepare,cpuStep,cpuAdvance} from '../engine.js';
import {measure} from '../inventory.js';

export const eligible=r=>r.delta<=1&&r.cost>0&&r.cost<r.cpu&&r.p95<=33.3&&r.ratio>=.9;
const rank=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];

// 동일한 모의 시간과 급수 명령으로 양쪽 경로의 실제 처리량을 잰다.
export async function profile(seed,state,advance,complete,full){
  const trial=experiment(structuredClone(seed)),cpu=[],cost=[],frames=[];
  if(state.capacity!==trial.capacity||state.d!==trial.d)throw Error('장치 비교 시 입자 간격과 한도가 다릅니다.');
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
      const span=prepare(state,1,dt,true);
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
    delta,mode:seed.mode??'legacy',capacity:state.capacity,p95:rank(frames,.95),frames:batch*runs,date:Date.now()};
}
export function probeSeed(seed){
  const load=structuredClone(seed);
  if(['realtime','precision'].includes(seed.mode)&&seed.fill===0&&
      seed.cups[0]?.type==='glass'&&seed.cups[1]?.type==='beaker')load.fill=100;
  return load;
}
// 빈 장면에서 한 스텝씩 매핑한 비용으로 실제 급수 장치를 고르면 GPU 묶음 실행의 이점이 사라진다.
async function probeBatches(s,gpu,seed,full,batch){
  const load=probeSeed(seed),trial=experiment(structuredClone(load));
  Object.assign(s,experiment(load));
  gpu.upload();
  let valid=true,delta=0,steps=0;
  const cpu=[],cost=[],frames=[];
  for(let i=0;i<=(full?5:3);i++){
    s.pour=trial.pour=i>0;
    const start=performance.now(),before=s.step;
    const {dt}=await batch(16000);
    gpu.draw();await gpu.complete();
    const ms=performance.now()-start;
    const t=performance.now();
    const target=Math.round(s.time*1e6);
    while(Math.round(trial.time*1e6)<target){
      const us=target-Math.round(trial.time*1e6);
      if(!(cpuAdvance(trial,us/1e6)>0))throw Error('CPU 비교 간격 부족');
      measure(trial);
    }
    const cpuMs=performance.now()-t;
    delta=Math.max(delta,...trial.inv.counts.map((v,k)=>Math.abs(v-s.inv.counts[k])));
    valid&&=s.created===trial.created&&s.n===trial.n&&!trial.inv.leaks&&!s.block&&!trial.block;
    if(i){steps+=s.step-before;cpu.push(cpuMs/dt);cost.push(ms/dt);frames.push(ms);}
  }
  const median=rank(cost,.5);
  return {cpu:rank(cpu,.5),cost:median,ratio:1000/Math.max(.001,median),valid,births:s.created,delta,
    mode:seed.mode,capacity:s.capacity,fill:load.fill,p95:rank(frames,.95),frames:steps,date:Date.now()};
}
export function probe(s,gpu,seed,full,batch){
  if(gpu.runBatch&&batch)return probeBatches(s,gpu,seed,full,batch);
  return profile(seed,s,gpu.step,()=>{gpu.draw();return gpu.complete();},full);
}
