// 공통 초기 조건으로 장치를 측정하고 GPU 실행 실패 시 같은 입력에서 CPU로 이어 간다.
import {experiment,cpuStep} from './engine.js';
import {measure} from './inventory.js';
import {profile} from './gpu/probe.js';
import {resolveMode,quality,preferGpu,automatic,sampleCost} from './backend.js';

import {vessel} from './vessels.js';

export async function runner(spec){
  const timed=spec.model==='pbf'&&spec.mode&&spec.mode!=='legacy';
  const config=timed?resolveMode(spec.mode):null;
  let mm=config?.mm||spec.mm||5;
  let gpu,why,record;
  const special=spec.cups.some(c=>c.shape);
  const supported=!timed&&!special&&spec.model==='pbf'&&!['cpu','wasm'].includes(spec.device);
  if(supported){
    try{
      // CPU를 지정한 경우 WGSL과 GPU 초기화 모듈을 불러오지 않는다.
      const {createGPU}=await import('./gpu/solver.js');
      gpu=await createGPU(spec.mm||2.5);
      if(gpu){
        record=spec.record;
        if(!record){
          const seed={...spec,...quality(mm)};
          const b=experiment(structuredClone(seed));
          record=await profile(seed,b,async dt=>{
            if(b.n)await gpu.step(b,dt);else cpuStep(b,dt);
            measure(b);
          },()=>{},spec.full);
        }
      }
    }catch(e){why=e.message;gpu?.dispose();gpu=null;record=null;}
  }
  const plan={backend:gpu&&preferGpu(record,spec.device)?'WebGPU':'CPU',
    reason:record?'급수 CPU '+record.cpu.toFixed(0)+' / 혼합 '+record.cost.toFixed(0)+' ms/모의 초'+
      (record.valid&&record.delta<=1&&record.births?'':' · 급수 대조 실패'):supported?'WebGPU 미지원':'CPU 직접 선택'};
  if(special)plan.reason='특수 용기 · CPU 형상 해석';
  if(timed&&spec.device==='wasm')plan.reason=config.label+' · 시간 제어 모드 WASM 미지원 · 같은 간격과 한도로 CPU JS 사용';
  if(why)plan.reason='WebGPU 초기화 실패 · '+why;
  if(spec.model!=='pbf')plan.reason='연구 사례 · CPU 기준 계산';
  if(plan.backend==='CPU'){gpu?.dispose();gpu=null;}
  if(!spec.mm&&spec.model==='pbf'&&supported&&gpu){
    try{
      const sizes=[5,4,2.5];
      if(!record.scores){
        record.scores=[];
        for(const candidate of sizes){
          const bench=experiment({...quality(candidate),cups:[vessel('square')],fill:Math.max(100,Math.min(spec.fill,250))});
          const score=await sampleCost(bench,gpu.step,spec.full?120:12);
          record.scores.push(score);
          if(score.ratio<.9||score.p95>33.3)break;
        }
      }
      mm=automatic(record.scores);
      const score=record.scores.find(v=>v.mm===mm);
      if(score)plan.reason+=' · 자동 '+mm+' mm 기준 수조 '+score.frames+'스텝 · P95 '+score.p95.toFixed(1)+' ms · '+score.ratio.toFixed(2)+'×';
    }catch(e){
      gpu.dispose();gpu=null;record=null;mm=5;
      plan.backend='CPU';plan.reason='품질 측정 중 WebGPU 중단 · '+e.message;
    }
  }
  const state=experiment({...spec,...plan,...(spec.model==='pockets'?{capacity:180000,d:mm*.001}:config?{d:config.d,capacity:config.capacity}:quality(mm)),...(spec.model==='neck'?{capacity:mm<5?80000:10000}:{})});
  if(spec.model==='dfsph'&&spec.device==='resident'){
    try{
      const {eligible,createResidentDF}=await import('./gpu/dfsph-resident.js');
      const reason=eligible(state);
      if(!reason)gpu=await createResidentDF();
      if(gpu){state.backend='WebGPU';state.reason='상주 DFSPH · 정지 원통 · 1스텝별 승인';}
      else state.reason='CPU DFSPH · '+(reason||'WebGPU 미지원');
    }catch(e){state.reason='CPU DFSPH · '+e.message;}
  }
  if(spec.model==='dfsph'&&spec.device==='webgpu'){
    if(!special&&spec.cups.length===2&&!spec.sigma&&mm>=4){
      try{
        gpu=await (await import('./gpu/dfsph.js')).createDFGPU();
        if(gpu){state.backend='WebGPU';state.reason='DFSPH 혼합 · 벽과 이웃은 CPU';}
        else state.reason='WebGPU 미지원 · CPU DFSPH';
      }catch(e){state.reason='CPU DFSPH · '+e.message;}
    }else state.reason='GPU DFSPH는 기본 용기 2개 · 4~5 mm · 표면장력 0에서 지원 · CPU 사용';
  }
  if(!gpu&&mm<4)state.reason+=' · 고해상도 CPU 저속 실행 · 통로가 허용하면 더 큰 입자 간격으로 새 실험 가능';
  if(!timed&&!gpu&&spec.model==='pbf'&&['auto','wasm'].includes(spec.device)){
    try{state.reason+=' · '+await (await import('./wasm/pool.js')).tune(state,spec);}
    catch(e){state.reason+=' · JS 유지 · '+e.message;}
  }
  async function advance(s,dt){
    if(gpu&&s.n){
      const before=s.step;
      try{return await gpu.step(s,dt);}
      catch(e){
        gpu.dispose();gpu=null;
        s.backend='CPU';s.reason='WebGPU 중단 · '+before+'스텝에서 복구 · '+e.message;
        if(s.model==='dfsph')throw Object.assign(Error(e.message),{retryCPU:true});
        if(s.step!==before)throw e;
      }
    }
    cpuStep(s,dt);
  }
  return {state,advance,record,dispose:()=>gpu?.dispose()};
}
