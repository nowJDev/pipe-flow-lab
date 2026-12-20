// 같은 초기 입자와 시간 간격으로 두 장치의 재고·계산 비용을 비교한다.
import {experiment,prepare,cpuStep,cpuAdvance} from '../engine.js';
import {measure} from '../inventory.js';

export const eligible=r=>r.delta<=1&&r.cost>0&&r.cost<r.cpu&&r.p95<=33.3&&r.ratio>=.9;
export function probeDecision(r){
  const motion=r?.move;
  const usable=!r?.timeout&&(!r?.empty||r.empty.valid)&&(!motion||motion.valid&&motion.cost>0&&motion.cost<.9*motion.cpu)&&
    (!motion||r.cost<.9*r.cpu);
  const reason=r?.timeout?'측정 시간 초과':!usable?'급수·이동 비교 미달':!r?.valid?'수지 또는 시간 불일치':!(r.births>0)?'급수 미확인':
    !(r.delta>=0&&r.delta<=1)?'분류 재고 불일치':
    !(Number.isFinite(r.cpu+r.cost+r.ratio+r.p95)&&r.cost>0&&r.cost<r.cpu)?'계산 비용':
    !(r.p95>=0&&r.p95<=33.3)?'묶음 지연':r.ratio<.9?'모의 시간 지연':'';
  const safe=!!r?.valid&&r.births>0&&r.delta>=0&&r.delta<=1;
  const faster=usable&&!!r&&Number.isFinite(r.cpu+r.cost+r.ratio+r.p95)&&r.p95>=0&&r.ratio>0&&r.cost>0&&r.cost<r.cpu;
  return {ok:!reason&&faster,reason,safe,faster,useGpu:safe&&faster,
    realtimeCandidate:!reason&&faster,sampleCount:r?.sampleCount??0};
}
function checkpoint(s){
  const {step,n,initial,created,drained,remainder,maxSpeed}=s;
  const counts=[...s.inv.counts];
  return {step,n,timeUs:Math.round(s.time*1e6),created,counts,remainder,maxSpeed,
    requested:s.requestedMl||0,unsent:s.unsent||0,
    balanced:initial+created===n+drained&&counts.reduce((x,y)=>x+y,0)===n};
}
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
export function probeSeed(seed,choices=[]){
  const load=structuredClone(seed);
  if(['realtime','precision'].includes(seed.mode)&&seed.fill===0&&
      seed.cups[0]?.type==='glass'&&seed.cups[1]?.type==='beaker')load.fill=100;
  else if(!seed.fill&&seed.cups.length===2&&seed.cups.some(c=>c.shape)&&
      !seed.cups.some(c=>c.type==='hourglass')&&seed.cups[0].type!=='funnel'&&seed.d>0){
    for(const fill of [20,10,1]){
      const wanted=Math.round(fill/(seed.d**3*1e6));
      if(wanted>seed.capacity){choices.push({fill,reason:'한도 초과'});continue;}
      if(experiment({...structuredClone(load),fill}).initial===wanted){
        choices.push({fill,reason:'배치 성공'});
        load.fill=fill;break;
      }
      choices.push({fill,reason:'초기 배치 부족'});
    }
  }
  return load;
}
// 빈 장면에서 한 스텝씩 매핑한 비용으로 실제 급수 장치를 고르면 GPU 묶음 실행의 이점이 사라진다.
async function probeBatches(s,gpu,seed,full,batch,load){
  const trial=experiment(structuredClone(load));
  for(const key of Object.keys(s))if(!(key in trial))delete s[key];
  Object.assign(s,experiment(structuredClone(load)));
  gpu.upload(0,true);
  const checks=[],diagnostic=!!seed.probeTrace;
  const replay=diagnostic?experiment(structuredClone(load)):null;
  let stopped=null,first=null;
  if(diagnostic)await gpu.readState();
  checks.push({phase:'upload',cpu:checkpoint(trial),gpu:checkpoint(s)});
  let valid=true,delta=0,steps=0;
  const cpu=[],cost=[],frames=[];
  for(let i=0;i<=(full?5:3);i++){
    s.pour=trial.pour=i>0;
    const start=performance.now(),before=s.step;
    // 추가 보정으로 잘린 접두부도 16 ms 전 구간을 마친 뒤 같은 길이로 비교한다.
    const journal=[];
    let pendingUs=16000;
    while(pendingUs>0){
      const part=await batch(pendingUs);
      const us=Math.round(part.dt*1e6);
      if(!(us>0&&us<=pendingUs))throw RangeError('장치 비교 구간 불일치');
      pendingUs-=us;
      if(diagnostic)journal.push(...part.journal);
    }
    const dt=.016;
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
    valid&&=s.created===trial.created&&s.n===trial.n&&!trial.inv.leaks&&!s.checkedLeaks&&!s.inv.leaks&&!s.block&&!trial.block;
    const left=checkpoint(trial),right=checkpoint(s);
    valid&&=left.balanced&&right.balanced&&left.timeUs===right.timeUs;
    const row={phase:i?'supply':'warmup',batch:i,cpu:left,gpu:right};
    if(diagnostic){
      replay.pour=i>0;
      for(const item of journal){
        if(stopped)break;
        try{
          const span=cpuAdvance(replay,item.dt);
          if(Math.abs(span-item.dt)>1e-9)stopped={step:replay.step,allowed:span,requested:item.dt};
          measure(replay);
        }catch(e){stopped={step:replay.step,reason:e.message};}
      }
      row.replay=stopped??checkpoint(replay);
    }
    if(!first&&(!valid||delta>1)){
      first=row;
      if(diagnostic){
        await gpu.readState();
        const transitions={};
        for(let j=0;j<Math.min(s.n,trial.n);j++){
          const a=trial.inv.place[j],b=s.inv.place[j];
          if(a===b)continue;
          const key=a+'→'+b;
          transitions[key]=(transitions[key]||0)+1;
          row.example??={id:s.id[j],cpu:[trial.x[j],trial.y[j],trial.z[j]],gpu:[s.x[j],s.y[j],s.z[j]]};
        }
        row.transitions=transitions;
      }
    }
    checks.push(row);
    if(i){steps+=s.step-before;cpu.push(cpuMs/dt);cost.push(ms/dt);frames.push(ms);}
  }
  const median=rank(cost,.5);
  return {cpu:rank(cpu,.5),cost:median,ratio:1000/Math.max(.001,median),valid:valid&&s.checkedLeaks===0&&s.auditedSteps===s.step,births:s.created,delta,
    checks,first,auditedSteps:s.auditedSteps,leaks:s.checkedLeaks,sampleCount:frames.length,selectedFill:seed.fill,mode:seed.mode,capacity:s.capacity,fill:load.fill,p95:rank(frames,.95),frames:steps,date:Date.now()};
}
// 같은 물량으로 작은 회전을 예행한다. 급수 구간의 물과 궤적은 재사용하지 않는다.
async function probeMotion(s,gpu,seed,move,deadline){
  const cpu=[],cost=[];
  const load=probeSeed(seed);
  const trial=experiment(structuredClone(load));
  for(const key of Object.keys(s))if(!(key in trial))delete s[key];
  Object.assign(s,experiment(load));
  for(const state of [trial,s]){
    state.action={from:0,start:0,points:[{...state.cups[0],a:.15}]};
  }
  gpu.upload(0,true);
  let delta=0;
  for(let i=0;i<4;i++){
    const start=performance.now(),before=s.time;
    if(start>=deadline)return {valid:false,timeout:true};
    while(s.time-before<.016-1e-9){
      const remaining=16000-Math.round((s.time-before)*1e6);
      const part=await move(remaining);
      if(!part){
        if(s.time===before)return {valid:false,reason:'이동 묶음 미지원'};
        break;
      }
      if(!(part.dt>0))throw Error('이동 시간 정지');
    }
    const dt=s.time-before,ms=performance.now()-start;
    const t=performance.now();
    while(Math.round((s.time-trial.time)*1e6)>0){
      const budget=Math.round((s.time-trial.time)*1e6)/1e6;
      if(!(cpuAdvance(trial,budget)>0))throw Error('이동 대조 시간 정지');
      measure(trial);
    }
    const cpuMs=performance.now()-t;
    if(i){cpu.push(cpuMs/dt);cost.push(ms/dt);}
    const left=checkpoint(trial),right=checkpoint(s);
    delta=Math.max(delta,...left.counts.map((n,j)=>Math.abs(n-right.counts[j])));
    if(!left.balanced||!right.balanced||left.timeUs!==right.timeUs||trial.inv.leaks||
        s.checkedLeaks||s.auditedSteps!==s.step||s.inv.leaks||delta>1||trial.obstacle||s.obstacle)
      return {valid:false,delta,reason:'이동 수지 또는 충돌'};
  }
  return {valid:true,cpu:rank(cpu,.5),cost:rank(cost,.5),delta};
}

export async function probe(s,gpu,seed,full,batch,move){
  const choices=[],load=probeSeed(seed,choices);
  if(gpu.runBatch&&batch){
    // 역방향에서는 벌집 내부의 1,280입자 CPU 대조만으로 2초가 소요될 수 있다.
    const budgetMs=seed.specialBatch?4000:2000;
    const deadline=performance.now()+budgetMs;
    let empty;
    if(seed.specialBatch&&!seed.fill&&load.fill){
      const r=await probeBatches(s,gpu,seed,false,batch,seed);
      empty={valid:r.valid&&r.births>0&&r.delta<=1,cpu:r.cpu,cost:r.cost,delta:r.delta};
    }
    const record=await probeBatches(s,gpu,seed,full,batch,load);
    if(empty)record.empty=empty;
    if(seed.specialBatch&&record.valid&&move&&load.fill>0){
      record.move=await probeMotion(s,gpu,seed,move,deadline);
      record.timeout=!!record.move.timeout||performance.now()>deadline;
    }
    return {...record,choices,budgetMs};
  }
  if(load.fill!==seed.fill){
    Object.assign(s,experiment(structuredClone(load)));
    gpu.upload();
  }
  const record=await profile(load,s,gpu.step,()=>{gpu.draw();return gpu.complete();},full);
  return {...record,choices,fill:load.fill,selectedFill:seed.fill};
}

// 초기 장치 대조와 실제 급수 중의 지연을 섞지 않는다.
export function batchHistory(){
  const bins=new Map();
  return {reset:()=>bins.clear(),add(n,ms,dt){
    if(!(ms>0&&dt>0&&Number.isFinite(ms+dt)))return null;
    const bin=Math.floor(n/1024);
    if(!bins.has(bin))bins.set(bin,[]);
    const rows=bins.get(bin);
    rows.push({ms,cost:ms/dt});
    if(rows.length>64)rows.shift();
    if(rows.length<20)return null;
    return {sampleCount:rows.length,p95:rank(rows.map(x=>x.ms),.95),ratio:1000/rank(rows.map(x=>x.cost),.5)};
  }};
}
