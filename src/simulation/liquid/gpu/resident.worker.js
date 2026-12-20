// 상주 PBF의 승인 경계와 제어 순서를 유지하고 장치 손실 시 같은 작업을 CPU에서 이어 간다.
import {preferGpu} from '../backend.js';
import {kernelOptions} from '../cup-support.js';
import {probe,probeDecision,batchHistory} from './probe.js';
import {integrate} from './integrate.js';
import {journal,retain,restore,confirmReplay,frameQueue,approval,retryMotion,bridgeMotion} from './resume.js';
import {experiment,control,prepare,cpuStep,cpuAdvance,snapshot} from '../engine.js';
import {advance,motionWindow} from '../motion.js';
import {add,timedPBF} from '../particles.js';
import {measure} from '../inventory.js';
import {resolveMode} from '../backend.js';
import {settleLimit,stepAdvisor,retryPrefix} from '../stability.js';
import {stageBudget,stepLimit} from '../cup-pace.js';

import {updateClasses} from '../classification.js';
import {clock} from '../clock.js';
import {batchCaps,batchTuner,batchBudget,batchSizer,retryLimit,batchWindow} from './batch.js';
import {stamp,phaseOf} from './profile.js';
let timerState=clock();
let epoch=0,batchId=0,appliedAtMs=0,approvedAtMs=0,deadline=Infinity,started=false;
let tuner,cap,requested;
let setup;
let workload;
function batchKey(){
  return {epoch:lose?epoch+1:epoch,jobId,batchId,baseStep:s.step,throughSeq:s.lastSeq,
    configRevision:s.lastSeq,layoutRevision:s.layoutRevision??0};
}
function chooseWindow(budgetUs,probing,slots=32){
  const phase=phaseOf(s),key=[phase,s.n>>10,s.layoutRevision??0,epoch].join('/');
  if(!probing&&key!==workload){
    workload=key;
    sizer?.reset();history.reset();recent=null;physicalDt=0;
  }
  const adaptive=!probing&&sizer;
  requested=adaptive?tuner.next(s.n,phase):size;
  const window=batchWindow(s,requested,budgetUs,probing?0:physicalDt*1e6,
    adaptive?Math.min(slots,sizer.next()):slots,!!adaptive);
  cap=window.cap;
  return window.count;
}
let size=16,sizer,physicalDt=0,previousBatch=false,lastProfile=0;
function report(){
  approvedAtMs=stamp();
  if(!s.validation||!started)return;
  const {time,step,n,created,initial,drained,block,unsent=0,remainder,requestedMl,compression,level}=s;
  send('approved',{approvedAtMs,time,step,n,created,initial,drained,block,unsent,remainder,requestedMl,compression:previousBatch?s.batchPeak:compression,level,
    auditedSteps:s.auditedSteps??0,leaks:s.checkedLeaks??null,flags:0});
  if(s.profile&&approvedAtMs-lastProfile>=500){
    lastProfile=approvedAtMs;send('profile',{profile:gpu?.profile.report()});
  }
}
const views=frameQueue();
function draw(){
  if(!gpu||!frame)return;
  const device=gpu,step=s.step,viewRevision=frame.viewRevision,population=s.n;
  views.request(slot=>{
    if(device!==gpu||s.step!==step||frame.viewRevision!==viewRevision)return;
    const submittedAtMs=stamp();
    device.draw(slot);
    return device.complete().then(()=>{
      if(device!==gpu)return;
      const completedAtMs=stamp();
      device.profile.add({draw:completedAtMs-submittedAtMs},population);
      send('frame',{step,viewRevision,submittedAtMs,completedAtMs});
    }).catch(e=>{if(device===gpu){lose=e.message;schedule();}});
  });
}
const history=batchHistory();
const advisor=stepAdvisor();
let lastFailure=null,firstFailure=null,recent=null;
function diagnose(e,detail={}){
  if(!e.failure)return;
  const {slot}=e.failure;
  lastFailure={...batchKey(),...e.failure,...detail,time:s.time,
    particleId:slot!=null&&slot<s.n?s.id[slot]:null};
  firstFailure??=lastFailure;
}
function proposal(us,probing){
  advisor.begin([epoch,s.lastSeq,phaseOf(s),s.n>>10].join('/'));
  return s.predictSteps&&!probing?advisor.plan(us):{us,extend:false};
}
let singleApproval,s,gpu,jobId,log,frame,timer,paused=true,initialized=false,failed=false,busy=true,lose=false;
let speed=1,lastSample=0,lastTime=0,ms=0,dt=0;
const commands=[],pool=[];
const send=(type,props={},transfer=[])=>postMessage({type,jobId,epoch,...props},transfer);
let pendingSample=false;
let lastDraw=-Infinity,lastRendered=-1;
function present(){
  // 표시 요청은 승인된 물리 상태에서만 발행한다. 카메라 재표시는 별도 경로다.
  if(!gpu||!frame||lastRendered===s.step)return;
  const now=performance.now();
  if(!paused&&now-lastDraw<12)return;
  lastDraw=now;lastRendered=s.step;
  draw();
}
function publish(){
  const now=performance.now();
  const buffer=gpu?null:pool.pop();
  pendingSample=!gpu&&!buffer;
  if(pendingSample)return;
  const sample=snapshot(gpu?{...s,n:0}:s,buffer);
  sample.firstFailure=firstFailure;
  sample.bridgeSteps=s.bridgeSteps??0;
  if(gpu)sample.attempts=gpu.profile.attempts();
  if(setup){
    setup.firstSampleMs??=now-setup.start;
    if(s.created)setup.firstBirthMs??=now-setup.start;
    sample.setup=setup;
  }
  if(gpu&&recent)sample.reason+=' · 최근 '+recent.sampleCount+'묶음 P95 '+recent.p95.toFixed(2)+' ms · '+recent.ratio.toFixed(2)+'×';
  const ratio=!paused&&lastSample?(s.time-lastTime)*1000/Math.max(1,now-lastSample):0;
  send('sample',{...sample,n:s.n,batchCap:cap,specialBatch:s.specialBatch,resident:!!gpu,mode:s.mode,capacity:s.capacity,profile:gpu?.profile.report(),approvedAtMs,appliedAtMs,ms,ratio,dt:previousBatch?physicalDt:dt,clock:timerState.stats()},buffer?[buffer]:[]);
  lastSample=now;lastTime=s.time;
}
function fail(e){
  failed=true;
  send('error',{reason:e.message,step:s?.step,failure:lastFailure,firstFailure});
}
// 승인 대기 시간이 쌓인 경우에만 타이머 지연 없이 다음 작업으로 양보한다.
const resume=new MessageChannel();
let queued=false;
resume.port1.onmessage=()=>{
  queued=false;
  if(!busy&&!failed)tick();
};
function schedule(){
  clearTimeout(timer);
  if(failed||busy||queued)return;
  if(!paused&&gpu&&timedPBF(s)&&timerState.pendingS>=.005){
    queued=true;
    resume.port2.postMessage(null);
  }else timer=setTimeout(tick,paused||timedPBF(s)?0:2);
}

function recordBirths(n){
  const born=[];
  for(let i=n;i<s.n;i++){
    born.push([s.x[i],s.y[i],s.z[i],s.u[i],s.v[i],s.w[i],s.inv.place[i],s.stream[i]]);
  }
  return born;
}
function recover(e){
  epoch++;views.close();gpu?.dispose();gpu=null;
  // 승인된 생성 ID만 재생한다. 장치 손실로 미승인 상태에 남은 입력은 다음 tick에서 다시 처리한다.
  const restored=restore(log,jobId,(state,m)=>control(state,m),(state,interval,{born,inlet})=>{
    advance(state,interval);
    for(const [x,y,z,u,v,w,place,stream,id] of born){
      const i=add(state,x,y,z,u,v,w);
      if(i<0||id!=null&&state.id[i]!==id)throw Error('복구 입자 ID 또는 한도 오류');
      state.stream[i]=stream;state.inv.place[i]=place;state.inv.origin[i]=0;
    }
    Object.assign(state,inlet);
    cpuStep(state,interval);measure(state);
  });
  if(!restored)throw Error('완료된 복구점을 찾지 못했습니다.');
  if(timedPBF(s))confirmReplay(singleApproval??s,restored);
  singleApproval=null;
  delete restored.inv.paths;
  const elapsed=restored.time-log.slots.at(-1).data.time;
  s=restored;previousBatch=false;
  s.backend='CPU';s.reason='WebGPU 상주 중단 · '+e.message+' · '+elapsed.toFixed(3)+' s CPU 재생 · 재생 구간의 개별 잔량은 달라질 수 있음';
  log=null;
}

async function consume(){
  while(commands.length){
    const command=commands[0];
    const inlet=command.inlet;
    // 배수는 입자 배열을 압축하므로 명령 전후 양쪽에 독립 복구점을 둔다.
    if(command.seq<=s.lastSeq){commands.shift();continue;}
    if(gpu&&(command.drain||inlet&&((inlet.nozzle??s.nozzle)!==s.nozzle||(inlet.nozzleZ??s.nozzleZ)!==s.nozzleZ||(inlet.height??s.height)!==s.height))){
      await gpu.readState();retain(log,s);
    }
    const begin=inlet?.pour&&!s.pour;
    if(begin||command.drain||command.pose||command.action){sizer?.reset();tuner?.reset();history.reset();recent=null;}
    control(s,command);
    appliedAtMs=stamp();
    if(begin&&s.validation&&!started){
      s.auditedSteps=0;s.checkedLeaks=undefined;
      started=true;
      deadline=s.time+(['audit','sweep'].includes(s.validation)?.25:6);
      timerState=clock();timerState.accrue(performance.now(),!paused,speed);
      gpu?.profile.reset();
      send('startSupply',{appliedAtMs,time:s.time,step:s.step});
    }
    if(gpu){
      if(command.drain){lastRendered=-1;gpu.upload();log.entries.push(command);retain(log,s);}
      else log.entries.push(command);
    }
    commands.shift();
  }
}
function stationary(){
  return !s.action&&!s.cups.some((c,i)=>['x','y','z','a','rx','ry'].some(k=>Math.abs((c[k]||0)-(s.targets[i][k]||0))>1e-8)||
    c.u||c.v||c.w||c.spin?.some(Boolean));
}
async function checkpoint(){
  const start=performance.now();
  await gpu.readState();
  if(s.inv.paths){s.inv.paths.clear();log.entries.push({clearPaths:true});}
  retain(log,s);
  gpu.profile.add({checkpoint:performance.now()-start},s.n);
}
async function submit(budgetUs,probing=false){
  const start=performance.now();
  let limit=s.specialBatch?stepLimit(s):4166,retries=0,rebuild=false,extend=false,refine=false;
  const hint=proposal(probing?limit:settleLimit(s,limit,stationary()),probing);
  limit=hint.us;extend=hint.extend;
  const current=batchKey;
  const adaptive=!probing&&sizer;
  // 짧은 실제 시간 예산에서 빈 하위 스텝을 제출하지 않도록 작업 수만 제한한다.
  // 실제 스텝 길이는 기존 CFL 조건과 남은 시간으로 GPU가 결정한다.
  let count=chooseWindow(budgetUs,probing);
  if(!count)return 0;
  for(;;){
    batchId++;
    try{
      const inject=!probing&&s.lossBoundary&&s.pour&&s.created>=12;
      if(inject){
        singleApproval=approval(s);
        send('lossBoundary',{phase:s.lossBoundary,step:s.step,created:s.created,time:s.time});
      }
      const population=s.n;
      const result=await gpu.runBatch({...current(),budgetUs,size:count,requested,cap,rebuild,extend,probing},current,limit);
      if(probing)return result;
      const elapsedMs=performance.now()-start;
      gpu.profile.recordBatch(current(),{n:population,requestedSteps:requested,acceptedSteps:result.journal.length,
        simulatedUs:result.dt*1e6,cap,retryMs:Math.max(0,elapsedMs-result.cost.fixed-result.cost.variable)});
      if(adaptive&&result.cost.count===cap)tuner.record({cap,elapsedMs,simulatedUs:result.dt*1e6,p95:recent?.p95??elapsedMs});
      gpu.profile.add({retried:retries,repaired:Number(extend||rebuild),approvedSteps:result.journal.length},s.n);
      if(inject&&s.lossBoundary==='before')throw Error('복구 로그 직전 손실 주입');
      log.entries.push(...result.journal);
      if(inject&&s.lossBoundary==='after'){
        singleApproval=null;
        send('lossBoundary',{phase:'confirmed',step:s.step,created:s.created,time:s.time});
        timerState.accept(result.dt);
        throw Error('복구 로그 직후 손실 주입');
      }
      // 예산으로 잘린 묶음과 복구 비용은 정상 스텝 비용에 섞지 않는다.
      if(adaptive&&result.cost.count===count&&!retries&&!extend&&!rebuild)sizer.add(result.cost);
      advisor.accept(result.journal);
      if(result.salvage)diagnose({failure:result.salvage},{recovered:result.journal.length});
      lastFailure=null;
      recent=history.add(s.n,performance.now()-start,result.dt);
      physicalDt=result.journal.at(-1).dt;
      previousBatch=true;
      return result.dt;
    }catch(e){
      if(e.reserve)continue;
      if(adaptive&&e.failure)tuner.record({failed:true});
      if(e.failure){
        diagnose(e,{limit,retries,extend,rebuild});
        advisor.reject(e.failure.flags);
        if(s.profile||s.validation){
          const slot=log.slots.at(-1);
          send('reject',{failure:lastFailure,replay:s.profile&&slot?
            {state:slot.data,entries:log.entries.slice(slot.offset)}:null});
        }
      }
      const prefix=retryPrefix(e,count);
      if(prefix){count=prefix;continue;}
      if(e.rebuild&&!rebuild){rebuild=true;continue;}
      if(e.extend){
        const next={4:6,6:8,8:12,12:16}[extend||4];
        if(!next)throw RangeError('GPU 보정 횟수 한도');
        // 정상 접두부가 긴 경우 새 반복을 실패 스텝에만 적용한다.
        extend=next;count=1;continue;
      }
      if(e.overflow&&s.useList!==false){s.useList=false;continue;}
      if(e.retryUs){
        // 실패한 묶음은 이미 롤백됐다. 앞쪽 정상 구간을 재계산해 승인해야
        // 뒤쪽 한 스텝의 짧은 재시도 간격이 모든 선행 스텝에 전파되지 않는다.
        // 시간 간격을 두 번 줄여도 잔차가 큰 경우 같은 간격에서 한 번만
        // 전체 이웃을 재구축하며 재계산한다. 승인 조건과 반복 상한은 유지한다.
        if(retries===2&&!refine){
          refine=true;rebuild=true;extend=16;count=1;continue;
        }
        try{limit=retryLimit(e.retryUs,++retries);}
        catch(exhausted){
          // 반려된 묶음은 원본 버퍼로 복원된 상태다. CPU에 넘길 때 승인 구간만 복제한다.
          if(probing||!log||!timedPBF(s))throw exhausted;
          await checkpoint();
          throw Object.assign(exhausted,{recoverable:true});
        }
      }else if(count>1&&e.message.includes('기록 한도'))count>>=1;
      else throw e;
    }
  }
}
// 이동 벽은 개별 시간 간격과 자세를 유지하고 읽기만 합친다. 하나라도 거절되면 단일 스텝으로 재검사한다.
async function moveBatch(budget,probing=false,retry=0,limit=4166,prefix=16){
  if(!gpu?.runBatch||s.singleMotion||s.useList===false)return 0;
  const start=performance.now();
  const hint=proposal(limit,probing);
  if(!retry)limit=hint.us;
  const count=chooseWindow(budget,probing,retry?1:prefix);
  if(!count)return 0;
  const motion=motionWindow(s,budget,limit,count);
  if(!motion)return 0;
  const size=motion.frames.length;
  batchId++;
  const current=batchKey;
  try{
    const result=await gpu.runBatch({...current(),size,requested,cap,budgetUs:size*motion.us,motion,probing,
      rebuild:retry>0,extend:retry?16:hint.extend},current,motion.us);
    if(probing)return result;
    advisor.accept(result.journal);
    if(result.salvage)diagnose({failure:result.salvage},{recovered:result.journal.length});
    log.entries.push(...result.journal);previousBatch=true;physicalDt=motion.us/1e6;
    const elapsedMs=performance.now()-start;
    recent=history.add(s.n,elapsedMs,result.dt);
    if(!retry&&sizer){
      sizer.add(result.cost);
      if(size===cap)tuner.record({cap,elapsedMs,simulatedUs:result.dt*1e6,p95:recent?.p95??elapsedMs});
    }
    return result.dt;
  }catch(e){
    if(e.reserve)return moveBatch(budget,probing,retry,limit,prefix);
    if(!probing){
      diagnose(e,{limit,retry,moving:true});
      advisor.reject(e.failure?.flags);
      const keep=retryPrefix(e,size);
      if(keep&&s.predictSteps)return moveBatch(budget,false,retry,motion.us,keep);
    }
    if(!probing)tuner.record({failed:true});
    // 거리장이 모호한 경우에도 묶음을 되돌린 뒤 단일 스텝에서 간격을 다시 정한다.
    if(e.failure?.flags===2)return 0;
    // 형상 입술에서 잔차가 커진 경우 미승인 묶음을 버리고 같은 자세부터 짧게 재계산한다.
    if(e.single||e.rebuild||e.extend||e.overflow||e.retryUs){
      if(s.specialBatch&&retry<3&&motion.us>=2)
        return moveBatch(budget,probing,retry+1,retry||e.retryUs?Math.floor(motion.us/2):motion.us);
      return 0;
    }
    throw e;
  }
}
async function tick(){
  busy=true;
  const start=performance.now();
  try{
    timerState.accrue(start,!paused,speed);
    if(gpu&&lose)throw Error(lose);
    await consume();
    const fast=started&&['sim','audit','audit6','sweep'].includes(s.validation);
    while(!paused&&!commands.length&&performance.now()-start<16){
      const pending=fast?.05:timerState.pendingS;
      let budget=timedPBF(s)?batchBudget(s.time,pending,deadline):0;
      if(gpu&&s.specialBatch)budget=stageBudget(s,budget,stationary()?0:.68);
      if(timedPBF(s)?!budget:pending<=.0005)break;
      if(gpu?.runBatch&&stationary()){
        if(!fast&&pending<.005&&budget<Math.round((deadline-s.time)*1e6))break;
        dt=await submit(budget);
      }else if(!gpu&&timedPBF(s)){
        dt=cpuAdvance(s,budget/1e6);
        measure(s);updateClasses(s,dt);
      }else{
        dt=await moveBatch(budget);
        if(!dt){
          if(previousBatch||gpu&&s.pour&&s.inletOverflow){await gpu.readState();previousBatch=false;}
          const n=s.n;
          const before=s.validation==='sweep'?s.cups.map(c=>({...c})):null;
          if(gpu&&timedPBF(s))singleApproval=approval(s);
          dt=prepare(s,1,timedPBF(s)?budget/1e6:pending,true);
          if(gpu){
            const born=recordBirths(n),originalDt=dt;
            let assisted=false;
            const key={jobId,epoch,batchId:++batchId,baseStep:s.step,throughSeq:s.lastSeq,configRevision:s.lastSeq,
              layoutRevision:s.layoutRevision??0};
            const t=performance.now();
            const row={phase:phaseOf(s),n,requested:1,cap:1,submitted:1};
            try{
              for(let attempt=0;;attempt++){
                try{await gpu.step(dt,n,undefined,row,before);break;}
                catch(e){
                  diagnose(e,{single:true,attempt});
                  const budget=retryMotion(s,singleApproval,e,dt,attempt);
                  if(budget==null||lose)throw e;
                  if(!budget||e.rolledBack&&e.failure?.mask===1&&attempt>0){
                    await gpu.readState();
                    retain(log,s);
                    if(s.validation)throw e;
                    // 벽 보정 거리가 남아 있을 때 간격을 계속 줄이면 위치 차분 속도가 증폭될 수 있다.
                    let result;
                    try{
                      result=bridgeMotion(s,originalDt,(copy,limit)=>{
                        const accepted=cpuAdvance(copy,limit);
                        measure(copy);updateClasses(copy,accepted);
                        return accepted;
                      });
                    }catch(reason){
                      throw Object.assign(Error(e.message+' · '+reason.message),{recoverable:true});
                    }
                    dt=result.dt;
                    Object.assign(s,result.state);
                    s.bridgeSteps=(s.bridgeSteps??0)+1;
                    delete s.separated;
                    assisted=true;
                    singleApproval=null;
                    retain(log,s);
                    gpu.upload(0,true);
                    break;
                  }
                  dt=prepare(s,1,budget,true);
                  if(!dt)throw RangeError('이동 재시도 간격 부족');
                  row.submitted++;
                }
              }
              row.accepted=1;row.us=Math.round(dt*1e6);
            }catch(e){row.rejected=e.message;throw e;}
            finally{gpu.profile.recordAttempt(key,{...row,elapsed:performance.now()-t});}
            singleApproval=null;
            const {pour,created,cursor,unsent,block,remainder,requestedMl,dose}=s;
            if(!assisted)log.entries.push({dt,born,inlet:{pour,created,cursor,unsent,block,remainder,requestedMl,dose}});
          }else{
            cpuStep(s,dt);measure(s);updateClasses(s,dt);
          }
        }
      }
      timerState.accept(dt);report();
      // 정지 요청과 함께 도착한 메시 판독은 마지막 표본이 전달된 뒤 시작한다.
      if(!fast&&!paused)present();
      if(gpu&&s.time-log.slots.at(-1).data.time>=.5-1e-9)await checkpoint();
      if(s.time>=deadline-1e-9){paused=true;break;}
      if(gpu&&lose)throw Error(lose);
      if(!fast&&timerState.pendingS<.0005)break;
    }
    // 정지·숨김 경계에서 남은 승인 기록을 정확한 위치와 함께 확정한다.
    if(paused&&gpu&&timedPBF(s)&&!lose&&s.step>log.slots.at(-1).data.step)await checkpoint();
    ms=performance.now()-start;
    if(paused){
      publish();
      present();
    }else if(performance.now()-lastSample>=16){
      present();
      publish();
    }
  }catch(e){
    if(gpu&&(e.recoverable||!(e instanceof RangeError))){
      try{recover(e);publish();}catch(reason){fail(reason);}
    }else fail(e);
  }finally{
    timerState.accrue(performance.now(),!paused,speed);
    busy=false;
    if(!paused||commands.length||gpu&&lose)schedule();
  }
}
async function init(m){
  const start=performance.now();
  jobId=m.jobId;
  const spec=m.spec,mm=spec.mm||5;
  const seed={...spec,...resolveMode(spec.mode,mm),...kernelOptions(spec)};
  size=[1,4,...batchCaps].includes(spec.maxBatchSteps)?spec.maxBatchSteps:spec.mode==='realtime'?24:16;
  if(spec.maxBatchSteps!=null&&spec.maxBatchSteps!==size)throw RangeError('지원하지 않는 묶음 크기');
  tuner=batchTuner(size);
  sizer=!spec.maxBatchSteps&&spec.tuneBatch!==false?batchSizer(32):null;
  let record=spec.record?.batchPolicy===seed.specialBatch?spec.record:null;
  s=experiment(structuredClone(seed));
  log=journal(jobId);
  pool.push(new ArrayBuffer(s.capacity*48),new ArrayBuffer(s.capacity*48));
  try{
    if(!m.canvas)throw Error('WebGPU 또는 전용 캔버스 미지원');
    if(spec.model!=='pbf'||s.cups.length!==2)throw Error('상주 모드는 단상 PBF 두 용기 전용');
    const cache=spec.fieldCache===false?null:{
      get:key=>m.localFields?.get(key),
      put:(key,item)=>send('localField',{key,item},[item.data.buffer]),
    };
    gpu=await integrate(s,m.canvas,message=>{lose=message;schedule();},info=>send('mesh',info),null,cache);
    m.localFields?.clear();
    setup={...gpu.setup,start,probeMs:0,cachedProbe:!!record&&!spec.full};
    if(frame)gpu.camera(frame);
    if(spec.device==='auto'||spec.full){
      if(!record||spec.full){
        const probeStart=performance.now();
        record=await probe(s,gpu,seed,spec.full,budget=>submit(budget,true),
          async budget=>(await moveBatch(budget,true))||null);
        record.batchPolicy=seed.specialBatch;
        setup.probeMs=performance.now()-probeStart;
        gpu.profile.reset();
        // 계산기가 참조하는 객체는 유지하고 시험 중 생긴 모든 누계를 비운다.
        const fresh=experiment(structuredClone(seed));
        for(const key of Object.keys(s))if(!(key in fresh))delete s[key];
        Object.assign(s,fresh);
        delete s.separated;
        gpu.upload(0,true);
      }
      if(!(spec.device==='auto'&&timedPBF(s)?probeDecision(record).useGpu:preferGpu(record,spec.device))){gpu.dispose();gpu=null;}
    }
    s.backend=gpu?'WebGPU 상주':'CPU';
    s.reason=gpu?'동일 장치 계산·렌더링 · 거리장 실험':'상주 성능 또는 재고 조건 미달 · '+probeDecision(record).reason;
    if(record&&timedPBF(s)){
      const decision=probeDecision(record);
      record={...record,decision};
      if(gpu)s.reason+=decision.realtimeCandidate?' · 실시간 후보':' · 실시간 미확인 ('+decision.reason+')';
    }
    if(record)s.reason+=(record.fill!=null?' · 비교 초기 '+record.fill+' mL':'')+' · CPU '+record.cpu.toFixed(2)+' / GPU '+record.cost.toFixed(2)+' ms/모의 초 · '+record.frames+
      '스텝 · 묶음 P95 '+record.p95.toFixed(2)+' ms · '+record.ratio.toFixed(2)+'× · 최대 재고 차이 '+record.delta+'입자';
    if(gpu){
      if(timedPBF(s)&&s.cups.some(c=>c.shape))s.inv.paths=new Map();
      retain(log,s);draw();
    }
  }catch(e){
    gpu?.dispose();gpu=null;log=null;
    record=null;s=experiment(seed);
    s.backend='CPU';s.reason='WebGPU 상주 초기화 실패 · '+e.message;
  }
  if(!gpu)s.specialBatch=false;
  send('ready',{backend:s.backend,record});publish();
  initialized=true;busy=false;timerState.accrue(performance.now(),!paused,speed);schedule();
}

onmessage=({data:m})=>{
  if(m.type==='init'){init(m).catch(fail);return;}
  if(m.type==='camera'){
    if(m.jobId!==jobId||m.epoch!==epoch)return;
    frame=m;
    if(gpu){
      try{
        gpu.camera(frame);
        // 복구본을 저장하는 동안 바뀐 화면은 물리 스텝이 같아도 다시 그린다.
        if(busy)lastRendered=-1;
        else draw();
      }
      catch(e){lose=e.message;schedule();}
    }
    return;
  }
  if(m.jobId!==jobId)return;
  if(m.type==='recycle'){pool.push(m.buffer);if(pendingSample&&!busy&&paused)publish();return;}
  if(m.type==='control'){commands.push(m);commands.sort((a,b)=>a.seq-b.seq);}
  if(m.type==='lose')lose='장치 손실 주입';
  if(m.type==='run'){
    paused=!(m.playing&&m.visible)||s?.time>=deadline;speed=m.speed;
    if(initialized)timerState.accrue(performance.now(),!paused,speed,busy);
  }
  schedule();
};
