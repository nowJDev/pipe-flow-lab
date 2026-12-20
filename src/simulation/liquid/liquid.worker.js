// 물리 시계와 이중 전송 버퍼를 관리하고 숨겨진 시간은 버린다.
import {filmPreview} from './film.js';
import {retryStep} from './checkpoint.js';
import {measure} from './inventory.js';
import {runner} from './runner.js';
import {timedPBF} from './particles.js';
import {stamp,profiler} from './gpu/profile.js';
import {control,prepare,snapshot,cpuAdvance} from './engine.js';

import {updateClasses} from './classification.js';
import {reviewLive,applyCorrection} from './transfer.js';
import {clock} from './clock.js';
const timerState=clock();
let profile,approvedAtMs,appliedAtMs,solve,s,jobId,running=false,busy=false,last=0,failed=false;
let prevClock=0,prevTime=0,dtLast=0;
let pool=[],commands=[],timer,ms=0,speed=1,ratio=0;
const send=(type,props={},transfer=[])=>postMessage({type,jobId,...props},transfer);
let pendingSample=false;
function publish(){
  pendingSample=!pool.length;
  if(pendingSample)return;
  const buffer=pool.pop();
  const now=performance.now();
  if(!running||now-prevClock>=400){
    ratio=running&&prevClock?(s.time-prevTime)*1000/(now-prevClock):0;
    prevTime=s.time;prevClock=now;
  }
  const film=s.filmScale&&s.backend==='CPU'&&s.model==='pbf'&&s.fluid==='water'?filmPreview(s):null;
  send('sample',{...snapshot(s,buffer),film,ms,ratio,clock:timerState.stats(),dt:dtLast,
    mode:s.mode,capacity:s.capacity,interval:s.multirate?(s.interval?.kind??'global'):null,epoch:0,approvedAtMs,appliedAtMs,profile:profile?.report()},[buffer]);
  last=performance.now();
}
function schedule(){
  clearTimeout(timer);
  if(!failed&&s&&!busy)timer=setTimeout(tick,running?2:0);
}
function error(e){
  failed=true;
  send('error',{reason:e.message,step:s?.step});
}
async function tick(){
  busy=true;
  try{
    const start=performance.now();
    timerState.accrue(start,running,speed);

    for(const m of commands){
      if(m.inlet?.pour&&!s.pour)appliedAtMs=stamp();
      control(s,m);
    }
    commands=[];
    while(running&&!commands.length&&timerState.pendingS>.0005&&performance.now()-start<15){
      const dt=timedPBF(s)?cpuAdvance(s,timerState.pendingS):await retryStep(s,(state,f)=>prepare(state,f,timerState.pendingS),solve);
      if(!s.box){measure(s);updateClasses(s,dt);}
      dtLast=dt;timerState.accept(dt);approvedAtMs=stamp();
      if(s.action?.review&&!s.action.reviewed){
        const key={jobId,epoch:0,planId:s.action.planId,step:s.step,throughSeq:s.lastSeq};
        const proposal=await reviewLive(s,key,()=>!running||commands.length>0);
        if(s.action.reviewed){
          // 대기 중인 중지·수동 조작을 받은 뒤에도 같은 계획인지 확인한다.
          await new Promise(resolve=>setTimeout(resolve,0));
          const applied=proposal&&running&&!commands.length&&applyCorrection(s,key,proposal);
          s.reviewNote=applied?'경로 보정 적용':'경로 보정 보류 · 기존 동작 유지';
        }
      }else if(s.recordPorts&&!s.action?.review){
        s.recordPorts=false;s.inv.portEvents=[];
        if(s.reviewNote==='이송 경로 관측 중')s.reviewNote='경로 보정 미적용';
      }
    }
    ms=performance.now()-start;
    if(running)profile?.add({cpu:ms});

    if(!running||performance.now()-last>=16)publish();
    if(!running)send('paused',{step:s.step});
  }catch(e){running=false;if(s.df?.failed)publish();error(e);}
  finally{timerState.accrue(performance.now(),running,speed);busy=false;if(running||commands.length)schedule();}
}
onmessage=async({data:m})=>{
  if(m.type==='init'){
    jobId=m.jobId;
    try{
      const run=await runner(m.spec);
      s=run.state;solve=run.advance;approvedAtMs=stamp();
      if(s.profile===true)profile=profiler(true);
      pool=[0,1].map(()=>new ArrayBuffer(s.capacity*48));
      send('ready',{backend:s.backend,record:run.record});
      publish();
      timerState.accrue(performance.now(),running,speed);
      schedule();
    }catch(e){error(e);}
  }else if(m.jobId===jobId){
    if(m.type==='recycle'){pool.push(m.buffer);if(pendingSample&&!busy&&!running)publish();return;}
    if(m.type==='control')commands.push(m);
    if(m.type==='run'){
      running=m.playing&&m.visible;speed=m.speed;
      if(s)timerState.accrue(performance.now(),running,speed,busy);
      prevClock=performance.now();prevTime=s?.time||0;
    }
    schedule();
  }
};
