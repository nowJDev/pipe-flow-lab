// 선택한 시험에서만 혼합 PBF를 실행하고 승인된 정수 체적과 입자별 크기를 전달한다.
import {mixedGpuProbe} from './mixed-gpu.js';
import {clock} from './clock.js';
import {mixedExperiment,mixedControl,mixedAdvance,mixedAdvanceGpu,mixedSnapshot} from './mixed.js';

const timer=clock(),pool=[];
let probe,checking=false,jobId,s,running=false,speed=1,failed=false,scheduled=false,ms=0,dt=0,last=0,dirty=true;
const stamp=()=>performance.timeOrigin+performance.now();
function fail(error){
  running=false;failed=true;probe?.dispose();
  postMessage({type:'error',jobId,reason:'혼합 간격 시험 정지 · '+error.message});
}
function publish(){
  if(!dirty||!pool.length||checking||failed)return;
  const buffer=pool.pop();
  const sample=mixedSnapshot(s,buffer),clockState=timer.stats();
  postMessage({...sample,jobId,mode:'legacy',type:'sample',dt,ms,clock:clockState,
    approvedAtMs:stamp(),ratio:clockState.ratio??0},[buffer]);
  last=performance.now();dirty=false;
}
function schedule(){
  if(!running||scheduled||failed||checking)return;
  scheduled=true;
  setTimeout(tick,0);
}
async function tick(){
  scheduled=false;
  if(!running||failed)return;
  try{
    const t=performance.now();
    timer.accrue(t,true,speed);
    while(timer.pendingS>=.0005&&performance.now()-t<12){
      if(probe){
        checking=true;
        try{
          // 소량에서는 비동기 판독이 압력 계산보다 비싸므로 배치 검증만 실행한다.
          const compute=s.n>=1024;
          dt=await mixedAdvanceGpu(s,timer.pendingS,probe,compute);
          if(!s.auditGpu){probe.dispose();probe=null;}
          else s.backend=compute?'WebGPU 압력 + CPU 경계':'CPU + WebGPU 배치';
        }finally{checking=false;}
      }else dt=mixedAdvance(s,timer.pendingS);
      if(!(dt>0))throw Error('물리 시간 정지');
      timer.accept(dt);dirty=true;
      if(!running||queued.length)break;
    }
    ms=performance.now()-t;
    if(!running||performance.now()-last>=16)publish();
    flush();
    schedule();
  }catch(error){fail(error);}
}
const queued=[];
async function handle(m){
  if(failed)return;
  try{
    if(m.type==='init'){
      jobId=m.jobId;
      s=mixedExperiment(m.spec);
      if(m.spec.device==='auto'){
        checking=true;
        try{probe=await mixedGpuProbe();}
        catch{s.reason+=' · GPU 대조 미지원';}
        finally{checking=false;}
        s.auditGpu=!!probe;
      }
      for(let i=0;i<3;i++)pool.push(new ArrayBuffer(s.capacity*64));
      publish();
    }else if(jobId===m.jobId){
      if(m.type==='run'){
        running=m.visible&&m.playing;
        speed=m.speed;timer.accrue(performance.now(),running,speed);
      }else if(m.type==='control'){
        mixedControl(s,m);dirty=true;
      }else if(m.type==='recycle')pool.push(m.buffer);
      if(!running||m.type==='control')publish();
      schedule();
    }
  }catch(error){fail(error);}
}
function flush(){
  while(!checking&&queued.length)handle(queued.shift());
}
onmessage=({data})=>{
  if(checking)queued.push(data);
  else handle(data).then(flush);
};
