// 상주 PBF의 승인 경계와 제어 순서를 유지하고 장치 손실 시 같은 작업을 CPU에서 이어 간다.
import {eligible,probe} from './probe.js';
import {integrate} from './integrate.js';
import {journal,retain,restore} from './resume.js';
import {experiment,control,prepare,cpuStep,snapshot} from '../engine.js';
import {advance} from '../motion.js';
import {add} from '../particles.js';
import {measure} from '../inventory.js';
import {quality} from '../backend.js';

let s,gpu,jobId,log,frame,timer,paused=true,failed=false,busy=true,lose=false;
let speed=1,clock=0,timeBudget=0,lastSample=0,lastTime=0,ms=0,dt=0;
const commands=[],pool=[];
const send=(type,props={},transfer=[])=>postMessage({type,jobId,...props},transfer);
function publish(){
  const now=performance.now();
  const buffer=gpu?null:pool.pop();
  if(!gpu&&!buffer)return;
  const sample=snapshot(gpu?{...s,n:0}:s,buffer);
  const ratio=!paused&&lastSample?(s.time-lastTime)*1000/Math.max(1,now-lastSample):0;
  send('sample',{...sample,n:s.n,resident:!!gpu,ms,ratio,dt},buffer?[buffer]:[]);
  lastSample=now;lastTime=s.time;
}
function fail(e){
  failed=true;
  send('error',{reason:e.message,step:s?.step});
}
function schedule(){
  clearTimeout(timer);
  if(!failed&&!busy)timer=setTimeout(tick,paused?0:2);
}

function recordBirths(n){
  const born=[];
  for(let i=n;i<s.n;i++){
    born.push([s.x[i],s.y[i],s.z[i],s.u[i],s.v[i],s.w[i],s.inv.place[i]]);
  }
  return born;
}
function recover(e){
  gpu?.dispose();gpu=null;
  // 승인된 생성 ID만 재생한다. 장치 손실로 미승인 상태에 남은 입력은 다음 tick에서 다시 처리한다.
  const restored=restore(log,jobId,(state,m)=>control(state,m),(state,interval,{born,inlet})=>{
    advance(state,interval);
    for(const [x,y,z,u,v,w,place] of born){
      const i=add(state,x,y,z,u,v,w);
      if(i<0)throw Error('복구 입자 한도 초과');
      state.inv.place[i]=place;state.inv.origin[i]=0;
    }
    Object.assign(state,inlet);
    cpuStep(state,interval);measure(state);
  });
  if(!restored)throw Error('완료된 복구점을 찾지 못했습니다.');
  const elapsed=restored.time-log.slots.at(-1).data.time;
  s=restored;
  s.backend='CPU';s.reason='WebGPU 상주 중단 · '+e.message+' · '+elapsed.toFixed(3)+' s CPU 재생 · 재생 구간의 개별 잔량은 달라질 수 있음';
  log=null;
}

async function consume(){
  while(commands.length){
    const command=commands[0];
    const inlet=command.inlet;
    // 배수는 입자 배열을 압축하므로 명령 전후 양쪽에 독립 복구점을 둔다.
    if(gpu&&(command.drain||inlet&&((inlet.nozzle??s.nozzle)!==s.nozzle||(inlet.height??s.height)!==s.height))){
      await gpu.readState();retain(log,s);
    }
    control(s,command);
    if(gpu){
      if(command.drain){gpu.upload();retain(log,s);}
      else log.entries.push(command);
    }
    commands.shift();
  }
}
async function tick(){
  busy=true;
  const start=performance.now();
  try{
    timeBudget=paused?0:Math.min(.05,timeBudget+(start-clock)*speed/1000);clock=start;
    if(gpu&&lose)throw Error(lose);
    await consume();
    while(!paused&&!commands.length&&timeBudget>0&&performance.now()-start<16){
      const n=s.n;
      dt=prepare(s);
      if(gpu){
        const born=recordBirths(n);
        await gpu.step(dt,n);
        const {pour,created,cursor,unsent,block,remainder}=s;
        log.entries.push({dt,born,inlet:{pour,created,cursor,unsent,block,remainder}});
        if(s.time-log.slots.at(-1).data.time>=.5){
          await gpu.readState();retain(log,s);
        }
      }else{
        cpuStep(s,dt);measure(s);
      }
      timeBudget-=dt;
    }
    ms=performance.now()-start;
    if(paused||performance.now()-lastSample>=40){
      gpu?.draw();
      publish();
    }
  }catch(e){
    if(gpu&&!(e instanceof RangeError)){
      try{recover(e);publish();}catch(reason){fail(reason);}
    }else fail(e);
  }finally{
    busy=false;
    if(!paused||commands.length||gpu&&lose)schedule();
  }
}
async function init(m){
  jobId=m.jobId;
  const spec=m.spec,mm=spec.mm||5;
  const seed={...spec,...quality(mm)};
  let record=spec.record;
  s=experiment(structuredClone(seed));
  log=journal(jobId);
  pool.push(new ArrayBuffer(s.capacity*24),new ArrayBuffer(s.capacity*24));
  try{
    if(!m.canvas)throw Error('WebGPU 또는 전용 캔버스 미지원');
    if(spec.model!=='pbf'||s.cups.length!==2)throw Error('상주 모드는 단상 PBF 두 용기 전용');
    gpu=await integrate(s,m.canvas,message=>{lose=message;schedule();});
    if(frame)gpu.camera(frame);
    if(s.n&&(spec.device==='auto'||spec.full)){
      if(!record||spec.full){
        record=await probe(s,gpu,seed,spec.full);
        // 계산기가 참조하는 객체는 유지하고 시험 중 생긴 모든 누계를 비운다.
        const fresh=experiment(structuredClone(seed));
        Object.assign(s,fresh);
        delete s.separated;
        gpu.upload();
      }
      if(spec.device==='auto'&&!eligible(record)){gpu.dispose();gpu=null;}
    }
    s.backend=gpu?'WebGPU 상주':'CPU';
    s.reason=gpu?'동일 장치 계산·렌더링 · 거리장 실험':'상주 성능 또는 재고 조건 미달';
    if(record)s.reason+=' · CPU '+record.cpu.toFixed(2)+' / GPU '+record.cost.toFixed(2)+' ms · '+record.frames+
      '회 제출·완료 P95 '+record.p95.toFixed(2)+' ms · '+record.ratio.toFixed(2)+'× · 최대 재고 차이 '+record.delta+'입자';
    if(gpu){retain(log,s);gpu.draw();}
  }catch(e){
    gpu?.dispose();gpu=null;log=null;
    record=null;s=experiment(seed);
    s.backend='CPU';s.reason='WebGPU 상주 초기화 실패 · '+e.message;
  }
  send('ready',{backend:s.backend,record});publish();
  busy=false;clock=performance.now();schedule();
}

onmessage=({data:m})=>{
  if(m.type==='init'){init(m).catch(fail);return;}
  if(m.type==='camera'){
    frame=m;
    if(gpu){
      try{gpu.camera(frame);if(!busy)gpu.draw();}
      catch(e){lose=e.message;schedule();}
    }
    return;
  }
  if(m.jobId!==jobId)return;
  if(m.type==='recycle'){pool.push(m.buffer);return;}
  if(m.type==='control')commands.push(m);
  if(m.type==='lose')lose='장치 손실 주입';
  if(m.type==='run'){
    paused=!(m.playing&&m.visible);speed=m.speed;
    clock=performance.now();timeBudget=0;
  }
  schedule();
};
