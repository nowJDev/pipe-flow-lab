// 액체 전용 버퍼 한도와 실측 시간으로 계산 장치를 선택한다.
export const levels=new Map([[5,2000],[4,5000],[2.5,20000],[2,50000],[1.5,100000],[1.25,200000]]);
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
