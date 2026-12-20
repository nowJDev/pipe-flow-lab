// 액체 전용 버퍼 한도와 실측 시간으로 계산 장치를 선택한다.
import {neighborLimit} from './gpu/neighbors.js';
// 단상 상주 계산에서 입자 수에 비례하는 버퍼만 산정한다. 화면 텍스처와 선택적 메시는 별도다.
export function particleBuffers(n,limits={}){
  if(!Number.isSafeInteger(n)||n<1)throw RangeError('입자 한도 오류');
  const max=Math.min(limits.maxBufferSize??Infinity,limits.maxStorageBufferBindingSize??Infinity);
  const listBytes=(6+neighborLimit)*n*4,compact=listBytes>max;
  const order=compact?4*n:listBytes;
  const point=n*64,draw=point*2,checkpoint=point,rollback=2*point;
  const total=point*2+draw+checkpoint+rollback+order+8*n+4+8*n+16*n;
  const largest=Math.max(point,order);
  return {total,largest,draw,checkpoint,rollback,compact,
    fits:largest<=max&&total<=(limits.budgetBytes??Infinity)&&(limits.maxStorageBuffersPerShaderStage??8)>=8};
}
export const levels=new Map([[5,2000],[4,5000],[2.5,20000],[2,50000],[1.5,100000],[1.25,200000]]);
export function resolveMode(mode='legacy',mm=5,limits){
  let label='기존 설정',capacity=levels.get(mm);
  if(mode==='realtime'){mm=5;capacity=3000;label='실시간 5 mm';}
  else if(mode==='precision'){mm=4;capacity=5000;label='정밀 4 mm';}
  else if(mode!=='legacy'||!capacity)throw RangeError('지원하지 않는 계산 모드 또는 입자 간격입니다.');
  const gpu=!limits||particleBuffers(capacity,limits).fits;
  return {mode,mm,d:mm/1000,capacity,label,gpu,reason:gpu?'':'WebGPU 장치 한도 초과 · 같은 간격과 한도로 CPU 사용'};
}
export function multirateEnabled({model,mode,device},option){
  return option==='1'&&model==='pbf'&&['realtime','precision'].includes(mode)&&device==='cpu';
}
export function remainingMl({capacity,mm},n){
  return Math.max(0,capacity-n)*mm**3/1000;
}
export function supplyBudget(plan,n,volume=300){
  if(!Number.isInteger(n)||n<0||!Number.isFinite(volume)||volume<0)throw RangeError('잘못된 급수 예약량');
  const required=n+Math.ceil(volume*1000/plan.mm**3);
  return {required,remainingMl:remainingMl(plan,n),fits:required<=plan.capacity};
}
export function useResident({model,mode='legacy',device,profile},special){
  return model==='pbf'&&(device==='resident'||(special||mode!=='legacy'||profile===true)&&['auto','webgpu'].includes(device));
}
export function quality(mm,limits){
  const capacity=levels.get(mm);
  if(!capacity||limits&&Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)<capacity*64)return null;
  return {d:mm/1000,capacity};
}
export function choose(device,cpu,gpu){
  const use=device!=='cpu'&&gpu>0&&(device==='webgpu'||gpu<cpu);
  return {backend:use?'WebGPU':'CPU',reason:device==='cpu'?'CPU 직접 선택':!gpu?
    'WebGPU 미지원 또는 장치 한도 초과 · CPU 사용':
    '2,000입자 스텝 중앙값 CPU '+cpu.toFixed(2)+' ms · GPU '+gpu.toFixed(2)+' ms'};
}
export async function measure(run,n){
  await run();
  const a=[];
  for(let i=0;i<n;i++){
    const t=performance.now();await run();a.push(performance.now()-t);
  }
  a.sort((x,y)=>x-y);
  return a[Math.floor(n/2)];
}

export function automatic(scores){
  const usable=scores.filter(v=>levels.has(v.mm)&&v.p95<=33.3&&v.ratio>=.9);
  return usable.length?Math.min(...usable.map(v=>v.mm)):5;
}
export async function sampleCost(s,step,frames){
  const times=[];
  await step(s,1/240);
  const start=s.time;
  for(let i=0;i<frames;i++){
    const t=performance.now();
    await step(s,Math.min(1/240,.25*s.d/(s.maxSpeed||.001)));
    times.push(performance.now()-t);
  }
  times.sort((a,b)=>a-b);
  return {mm:s.d*1000,p95:times[Math.ceil(frames*.95)-1],median:times[Math.floor(frames/2)],
    ratio:(s.time-start)*1000/Math.max(.001,times.reduce((a,b)=>a+b)),frames};
}
export function preferGpu(record,device){
  if(!record||device==='cpu')return false;
  const {cpu,cost,births,valid,delta}=record;
  return valid&&births>0&&delta<=1&&Number.isFinite(cpu+cost)&&cost>0&&
    (device!=='auto'||cost<.9*cpu);
}
