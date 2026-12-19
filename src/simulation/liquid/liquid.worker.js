// 물리 시계와 이중 전송 버퍼를 관리하고 숨겨진 시간은 버린다.
import {retryStep} from './checkpoint.js';
import {measure} from './inventory.js';
import {runner} from './runner.js';
import {control,prepare,snapshot} from './engine.js';

let solve,s,jobId,running=false,busy=false,clock=0,budget=0,last=0,failed=false;
let prevClock=0,prevTime=0,dtLast=0;
let pool=[],commands=[],timer,ms=0,speed=1,ratio=0;
const send=(type,props={},transfer=[])=>postMessage({type,jobId,...props},transfer);
function publish(){
  if(!pool.length)return;
  const buffer=pool.pop();
  const now=performance.now();
  if(!running||now-prevClock>=400){
    ratio=running&&prevClock?(s.time-prevTime)*1000/(now-prevClock):0;
    prevTime=s.time;prevClock=now;
  }
  send('sample',{...snapshot(s,buffer),ms,ratio,dt:dtLast},[buffer]);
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
    budget=running?Math.min(.05,budget+Math.max(0,start-clock)*speed/1000):0;
    clock=start;

    for(const m of commands)control(s,m);
    commands=[];
    while(running&&budget>0&&performance.now()-start<15){
      const dt=await retryStep(s,prepare,solve);
      if(!s.box)measure(s);
      dtLast=dt;budget-=dt;
    }
    ms=performance.now()-start;

    if(!running||performance.now()-last>=32)publish();
    if(!running)send('paused',{step:s.step});
  }catch(e){error(e);}
  finally{busy=false;if(running||commands.length)schedule();}
}
onmessage=async({data:m})=>{
  if(m.type==='init'){
    jobId=m.jobId;
    try{
      const run=await runner(m.spec);
      s=run.state;solve=run.advance;
      pool=[0,1].map(()=>new ArrayBuffer(s.capacity*24));
      send('ready',{backend:s.backend,record:run.record});
      publish();
      clock=performance.now();
      schedule();
    }catch(e){error(e);}
  }else if(m.jobId===jobId){
    if(m.type==='recycle'){pool.push(m.buffer);return;}
    if(m.type==='control')commands.push(m);
    if(m.type==='run'){
      running=m.playing&&m.visible;speed=m.speed;
      clock=performance.now();budget=0;prevClock=clock;prevTime=s?.time||0;
    }
    schedule();
  }
};
