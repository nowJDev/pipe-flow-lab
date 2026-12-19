// 공통 초기 조건으로 장치를 측정하고 GPU 실행 실패 시 같은 입력에서 CPU로 이어 간다.
import {experiment,cpuStep} from './engine.js';
import {quality,choose,measure,automatic,sampleCost} from './backend.js';
import {createGPU} from './gpu/solver.js';
import {vessel} from './vessels.js';

export async function runner(spec){
  let mm=spec.mm||5;
  let gpu,cpu=0,cost=0,why,record;
  const special=spec.cups.some(c=>c.shape);
  const supported=!special&&spec.model==='pbf'&&spec.device!=='cpu';
  if(supported){
    try{
      gpu=await createGPU(spec.mm||2.5);
      if(gpu){
        record=spec.record;
        if(!record){
          const trial=()=>experiment({...quality(5),cups:[vessel('square')],fill:250});
          const a=trial(),b=trial();
          cpu=await measure(()=>cpuStep(a,.001),7);
          cost=await measure(()=>gpu.step(b,.001),7);
          if(b.n!==a.n||b.compression>.5)throw Error('GPU 기준 수조 검사 실패');
          record={cpu,cost,date:Date.now()};
        }
      }
    }catch(e){why=e.message;gpu?.dispose();gpu=null;record=null;}
  }
  const plan=choose(supported?spec.device:'cpu',record?.cpu,record?.cost);
  if(special)plan.reason='특수 용기 · CPU 형상 해석';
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
  const state=experiment({...spec,...plan,...(spec.model==='pockets'?{capacity:180000,d:mm*.001}:quality(mm)),...(spec.model==='neck'?{capacity:mm<5?80000:10000}:{})});
  if(!gpu&&mm<4)state.reason+=' · 고해상도 CPU 저속 실행';
  async function advance(s,dt){
    if(gpu&&s.n){
      const before=s.step;
      try{return await gpu.step(s,dt);}
      catch(e){
        gpu.dispose();gpu=null;
        s.backend='CPU';s.reason='WebGPU 중단 · '+before+'스텝에서 복구 · '+e.message;
        if(s.step!==before)throw e;
      }
    }
    cpuStep(s,dt);
  }
  return {state,advance,record};
}
