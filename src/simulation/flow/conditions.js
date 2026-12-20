// 건조 공기의 물성과 격자별 완화 시간, 하중 기준량을 검증한다.
import { wind } from './domain.js';

export const U=.065;
export const tau=(d,c)=>.5+3*(c?.uLat??U)*d/(c?.reD??30);
export const toMs=(value,unit)=>unit==='km/h'?Number(value)/3.6:Number(value);

export function collisionRates(solver={},t) {
  const {collision='bgk',lambda=3/16,population='raw',forceMode='legacy'}=solver;
  if(!Number.isFinite(t)||t<=.5)invalid('격자 완화 시간이 유효하지 않습니다.');
  if(collision==='mrt' && solver.lattice==='d2q9')invalid('D2Q9에서는 D3Q19의 MRT를 사용할 수 없습니다.');
  if(!['raw','shifted'].includes(population)||!['legacy','centered'].includes(forceMode))
    invalid('분포 표현 또는 하중 방식이 올바르지 않습니다.');
  if(solver.population==='shifted' && collision==='mrt')invalid('이동 분포의 MRT는 검증되지 않았습니다.');
  const shear=1/t;
  if(!['bgk','trt','mrt'].includes(collision) || !Number.isFinite(lambda) || lambda<=0)
    invalid('충돌식 또는 Λ가 올바르지 않습니다.');
  const odd=collision==='bgk'?shear:1/(.5+lambda/(t-.5));
  if(!(shear>0 && shear<2 && odd>0 && odd<2)) invalid('이완율은 0과 2 사이여야 합니다.');
  if(collision==='mrt') {
    const {bulk=1,third=1,fourth=1}=solver.rates??{};
    if(![bulk,third,fourth].every(x=>Number.isFinite(x) && x>0 && x<2)) invalid('MRT 이완율 범위 오류');
    return {collision,shear,bulk,third,fourth};
  }
  return {collision,shear,odd};
}

// 충돌 후 역전달에는 한 번의 충돌에서 소실된 모드를 복원할 수 없다.
export function localRates(solver,t) {
  const rates=collisionRates(solver,t);
  for(const [mode,rate] of Object.entries(rates)) {
    if(mode!=='collision' && Math.abs(1/rate-1)<=.01+1e-12)
      invalid(mode+' 모드의 격자 교환 비율이 불안정합니다.');
  }
  return rates;
}

function invalid(message,partial) {
  throw Object.assign(new RangeError(message),{code:partial?'unsupported':'conditions',partial});
}

function number(value,label,positive=true) {
  if((typeof value!=='number' && !(typeof value==='string' && value.trim()))
    || !Number.isFinite(+value) || (positive && +value<=0))
    invalid(label+'에 '+(positive?'양수':'숫자')+'를 입력하세요.');
  return +value;
}

export function resolveConditions(input={},levels=[8],angle=270) {
  const {mode='demo',originD=[0,0,0]}=input;
  if(!['demo','physical'].includes(mode)) invalid('지원하지 않는 조건입니다.');
  const basis=wind(angle);
  const reference={eD:basis.world(1,0,0),eL:[0,1,0],eS:basis.world(0,0,1)};
  const c={mode,reD:30,uLat:U,reference,requestLoads:mode==='physical'||!!input.requestLoads};
  if(c.requestLoads) {
    if(!Array.isArray(originD)||originD.length!==3) invalid('기준점은 세 좌표입니다.');
    reference.originD=originD.map((v,i)=>number(v,'기준점 '+'xyz'[i],false));
    if(mode==='physical') {
      const lengthM=number(input.lengthM,'길이 D'), speedMs=number(input.speedMs,'풍속');
      const temperatureC=number(input.temperatureC,'기온',false), T=temperatureC+273.15;
      if(T<=0) invalid('기온은 −273.15°C보다 높아야 합니다.');
      const densityKgM3=number(input.densityKgM3,'밀도');
      const mu=1.716e-5*(T/273)**1.5*384/(T+111), nu=mu/densityKgM3;
      const reD=speedMs*lengthM/nu, mach=speedMs/Math.sqrt(1.4*287.05*T);
      const dynamicPressurePa=densityKgM3*speedMs**2/2;
      Object.assign(c,{lengthM,speedMs,temperatureC,densityKgM3,mu,nu,reD,mach,dynamicPressurePa});
      if(![nu,reD,mach,dynamicPressurePa].every(v=>Number.isFinite(v)&&v>0)) invalid('물성 환산 범위를 벗어났습니다.');
      if(reD<20-1e-12 || reD>30+1e-12 || mach>=.1)
        invalid('지원 범위는 20 ≤ Re ≤ 30, Ma < 0.1입니다.',c);
      const areaM2=number(input.areaM2,'면적 A'), momentLengthM=number(input.momentLengthM,'기준 길이 L');
      Object.assign(c,{areaM2,momentLengthM,reL:speedMs*momentLengthM/nu});
      Object.assign(reference,{lengthM,areaM2,momentLengthM,areaOverD2:areaM2/lengthM**2,momentLengthOverD:momentLengthM/lengthM});
    } else {
      reference.areaOverD2=number(input.areaOverD2,'A/D²');
      reference.momentLengthOverD=number(input.momentLengthOverD,'L/D');
    }
    number(reference.areaOverD2*reference.momentLengthOverD,'기준량');
  }
  if(levels.length>1 && input.schemaVersion!=='4.0' && input.solver?.population==='shifted')invalid('국소 격자 교환은 원래 분포만 지원합니다.');
  if(levels.length>1 && input.schemaVersion!=='4.0' && (input.solver?.collision??'bgk')!=='bgk')
    invalid('국소 격자는 BGK 충돌만 지원합니다.');
  c.levels=levels.map(d=>{
    const t=tau(d,c);
    if(!Number.isFinite(t)||t<=.5) invalid('격자 완화 시간이 유효하지 않습니다.',c);
    if(levels.length>1 && Math.abs(t-1)<=.01+1e-12)
      invalid(d+'셀 격자의 교환 비율이 불안정합니다. 균일 격자를 사용하세요.',c);
    if(levels.length>1 && input.schemaVersion==='4.0') localRates(input.solver,t);
    return {d,uLat:U,tau:t,omega:1/t,dtS:c.speedMs?U*c.lengthM/d/c.speedMs:undefined};
  });
  return c;
}


// 실험 자료와 외부 연구 해석기의 SI 조건만 정규화한다. 예제 LBM의 Re 허용 범위와 독립적이다.
export function researchConditions(input){
  const keys=['densityKgM3','speedMs','areaM2','lengthM','turbulenceIntensity','turbulenceLengthM'];
  if(keys.some(k=>!Number.isFinite(input?.[k])||input[k]<=0)||!Number.isFinite(input.yawDeg)||
      input.turbulenceIntensity>1)invalid('SI 물성·기준량과 난류 유입 조건 누락');
  if(input.groundMs!==0||input.wheelRadS!==0||input.transition!=='fully-turbulent'||input.wall!=='resolved')
    invalid('고정 지면·정지 형상·완전 난류·벽 직접 해상 조건만 대조할 수 있습니다.');
  const {speedMs,densityKgM3,lengthM,mach}=input;
  if(input.compressible||mach!==undefined&&!(Number.isFinite(mach)&&mach>=0&&mach<.3))
    invalid('압축성 또는 Mach 범위 미지원');
  const muPaS=input.muPaS===undefined?densityKgM3*input.nuM2S:input.muPaS;
  const nuM2S=muPaS/densityKgM3;
  const consistent=(x,y)=>x===undefined||Number.isFinite(x)&&Math.abs(x-y)<=1e-9*y;
  if(!Number.isFinite(muPaS)||muPaS<=0||!consistent(input.nuM2S,nuM2S))
    invalid('점성계수와 동점성계수 누락 또는 불일치');
  const reD=speedMs*lengthM*densityKgM3/muPaS,dynamicPressurePa=.5*densityKgM3*speedMs**2;
  if(![reD,dynamicPressurePa].every(v=>Number.isFinite(v)&&v>0))invalid('실험 물성 환산 범위 초과');
  if(!consistent(input.reD,reD))invalid('입력 Re와 물성 불일치');
  return {...input,muPaS,nuM2S,reD,dynamicPressurePa};
}

export function fvmConditions(input){
  const c=researchConditions(input);
  if(!Number.isFinite(c.pressurePa)||c.inletPressurePa!==undefined&&
    (!Number.isFinite(c.inletPressurePa)||c.inletPressurePa<=c.pressurePa))invalid('압력 기준 또는 구동 압력 오류');
  const alpha=(c.alphaDeg??0)*Math.PI/180,yaw=c.yawDeg*Math.PI/180;
  if(!Number.isFinite(c.alphaDeg??0)||!Number.isFinite(alpha)||!Number.isFinite(yaw))invalid('받음각·편요각 오류');
  const dragAxis=[Math.cos(alpha)*Math.cos(yaw),Math.sin(alpha),Math.cos(alpha)*Math.sin(yaw)];
  const liftAxis=[-Math.sin(alpha)*Math.cos(yaw),Math.cos(alpha),-Math.sin(alpha)*Math.sin(yaw)];
  const k=1.5*(c.speedMs*c.turbulenceIntensity)**2;
  const omega=Math.sqrt(k)/(.09**.25*c.turbulenceLengthM);
  const inflow=dragAxis.map(x=>x*c.speedMs);
  for(const [key,values] of Object.entries({dragAxis,liftAxis,inflow})){
    const a=c[key];
    if(a!==undefined&&(!Array.isArray(a)||a.length!==3||
      !values.every((x,i)=>Number.isFinite(a[i])&&Math.abs(x-a[i])<=1e-9*Math.max(1,Math.abs(x)))))
      invalid('유입 속도와 기준축 불일치 · '+key);
  }
  for(const [key,x] of Object.entries({k,omega}))if(!Number.isFinite(x)||x<=0||c[key]!==undefined&&
    (!Number.isFinite(c[key])||Math.abs(c[key]-x)>1e-9*x))invalid('유입 난류량 불일치 · '+key);
  return {...c,dragAxis,liftAxis,inflow,k,omega};
}
