// 방향별 용기의 통로·물량·장치 조건과 검증된 상주 묶음 경로를 구분한다.
import {allNames} from './vessels.js';
import {model} from './geometry/compile.js';
import {levels,resolveMode,supplyBudget} from './backend.js';

export function motionKind(a,b){
  return a==='hourglass'||b==='hourglass'?'sealed':a==='funnel'?'empty':b==='funnel'?'through':'store';
}

export function cupRoute(spec,limits){
  const {cups=[],mode,mm=5,fluid='water',device='auto',fill=0}=spec;
  const [a,b]=cups.map(c=>c.type);
  const motion=motionKind(a,b);
  const key=['uniform-5',a,b,motion,mode,mm,spec.model,fluid,device,fill,spec.rate,spec.full===true].join('/');
  const cells=Math.min(...cups.map(c=>model(c.type)?.width??Infinity))/mm;
  const result={key,mm,motion,cells,supported:false,batch:false,route:'unsupported'};
  if(cups.length!==2||!cups.every(c=>Object.hasOwn(allNames,c.type))||!levels.has(mm)||!(cells>=4))
    return {...result,reason:'지원하지 않는 용기 또는 통로 폭 부족'};
  const plan=resolveMode(mode,mm,limits);
  const initial=Math.round(fill*1000/mm**3);
  if(plan.mm!==mm||!Number.isSafeInteger(initial)||initial<0||initial>plan.capacity)
    return {...result,reason:'선택 간격과 계산 모드 또는 초기량 불일치'};
  const {required,fits}=supplyBudget(plan,initial);
  Object.assign(result,{required,fitsSupply:fits,capacity:plan.capacity});
  if(!plan.gpu&&['resident','webgpu'].includes(device))return {...result,reason:plan.reason};
  result.supported=true;
  if(device==='cpu'||device==='wasm'||!plan.gpu)return {...result,route:'cpu',reason:plan.reason||'직접 선택'};
  const special=cups.some(c=>c.shape);
  const eligible=spec.model==='pbf'&&mode==='legacy'&&fluid==='water'&&special&&
    motion!=='sealed'&&motion!=='empty'&&mm>=2&&spec.specialBatch!==false;
  const baseline=mm===2.5&&[a,b].sort().join('/')==='glass/honeycomb';
  // 추가 형상은 전체 장치 비교 또는 명시적 상주 요청에서만 시험한다.
  const batch=eligible&&(baseline||spec.full===true||device==='resident');
  const reason=batch?(baseline?'기존 상주 묶음':'추가 형상 묶음 시험'):
    motion==='sealed'?'밀폐 용기':motion==='empty'?'사전 배출':eligible?'검증 전 균일 경로 유지':'기존 장치 선택';
  return {...result,route:batch?'batch':'standard',batch,reason};
}
// 2.5 mm 용기에서 비용이 커진 병렬 행과 국소 갱신은 별도 측정할 때만 사용한다.
export function kernelOptions(spec){
  const specialBatch=supportsSpecialBatch(spec);
  const partialRows=spec.partialRows===true;
  const parallelPBF=!partialRows&&(spec.parallelPBF??!specialBatch);
  return {specialBatch,parallelPBF,partialRows};
}
export function supportsSpecialBatch(spec){
  return spec.mode==='legacy'&&cupRoute(spec).batch;
}
