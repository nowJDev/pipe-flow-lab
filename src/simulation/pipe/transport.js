// 정상 단상 배관의 마찰·고도·국소 손실과 원통 열저항을 SI 단위로 적분한다.
import {makePath,radius} from './geometry.js';

const positive=v=>Number.isFinite(v)&&v>0;
const valid=(condition,label)=>{if(!condition)throw RangeError('정상 배관 입력 오류 · '+label);};
const reject=reason=>({stations:[],losses:null,heatW:null,balance:null,reason});

function darcy(re,relative){
  if(!re)return 0;
  if(re<2300)return 64/re;
  if(re<4000)return null;
  let x=6;
  for(let i=0;i<64;i++){
    const y=-2*Math.log10(relative/3.7+2.51*x/re);
    if(positive(y)&&Math.abs(y-x)<1e-11)return 1/(y*y);
    x=y;
  }
  return null;
}

export function solvePipe(segments,inlet,fluid){
  valid(Array.isArray(segments)&&segments.length&&inlet&&fluid,'구간·입구·유체');
  valid([inlet,fluid,...segments].every(a=>a&&(a.unit===undefined||a.unit==='SI')),'단위는 SI');
  const {flowM3S:Q,pressurePa,temperatureK}=inlet;
  const {densityKgM3:rho,muPaS:mu,cpJKgK:cp}=fluid;
  valid([rho,mu,cp,pressurePa,temperatureK].every(positive)&&Number.isFinite(Q),'물성과 입구 조건');
  if(Q<0)return reject('역류 미지원');
  const {innerM:D}=segments[0];
  valid(positive(D),'내경');
  const velocityMs=4*Q/(Math.PI*D*D),re=rho*velocityMs*D/mu;
  valid(Number.isFinite(re)&&Number.isFinite(rho*velocityMs**2),'Re 계산 범위 초과');
  if(re>=2300&&re<4000)return reject('천이 영역 · 유량을 조절하세요.');
  let p=pressurePa,T=temperatureK,x=0,frictionPa=0,localPa=0,heightPa=0,heatW=0,unknown=false;
  const stations=[{x,pressurePa:p,temperatureK:T,lossPa:0,velocityMs,re}];
  for(const segment of segments){
    const {lengthM:L,roughnessM:rough,riseM:dz=0,K=0,kSource,equivalentLengthM:extra=0,
      outerM:B,wallWmK:k,insideWm2K:hi,outsideWm2K:ho,ambientK:ambient,insulated}=segment;
    valid(segment.innerM===D&&positive(L)&&Number.isFinite(dz)&&Math.abs(dz)<=L*(1+1e-12)&&
      Number.isFinite(rough)&&rough>=0&&rough<D,'길이·일정 내경·고도차·거칠기');
    valid([K,extra].every(v=>Number.isFinite(v)&&v>=0)&&!(K&&extra)&&
      (!(K||extra)||typeof kSource==='string'&&kSource.trim()),'손실계수 출처 또는 중복');
    if(segment.curved&&Q&&!extra&&!K)unknown=true;
    const friction=darcy(re,rough/D);
    if(friction==null)return reject('마찰계수 미수렴');
    const dynamic=.5*rho*velocityMs**2;
    const wall=friction*(L/D)*dynamic,local=(K+friction*extra/D)*dynamic,rise=rho*9.80665*dz;
    frictionPa+=wall;localPa+=local;heightPa+=rise;
    p-=wall+local+rise;
    if(!positive(p))return reject('절대압 범위 초과');
    if(!Q)T=null;
    else if(!insulated){
      valid([B,k,hi,ho,ambient].every(positive)&&B>D,'외경과 열전달 조건');
      const R=(1/(hi*D)+Math.log(B/D)/(2*k)+1/(ho*B))/(Math.PI*L);
      const out=ambient+(T-ambient)*Math.exp(-1/(rho*Q*cp*R));
      heatW+=rho*Q*cp*(T-out);
      T=out;
    }
    x+=L;
    valid(Number.isFinite(x+heatW+friction+frictionPa+localPa+heightPa)&&(!Q||positive(T)),'수치 범위 초과');
    stations.push({x,pressurePa:p,temperatureK:T,lossPa:frictionPa+localPa,velocityMs,re,friction});
  }
  return {stations,losses:{frictionPa,localPa:unknown?null:localPa,totalPa:unknown?null:frictionPa+localPa,heightPa},
    heatW:Q?heatW:null,balance:{pressurePa:pressurePa-p-frictionPa-localPa-heightPa,
      heatW:Q?rho*Q*cp*(temperatureK-T)-heatW:null},
    reason:!Q?'무유량 · 정수압만 계산':unknown?'곡관 자료 없음 · 직관 상당 손실만 계산':null};
}

export function solvePreset(id,inlet,ns=128){
  valid(['straight','elbow','coil'].includes(id)&&Number.isInteger(ns)&&ns>=2&&ns<=2048,'형상 또는 분할');
  const {frames,length}=makePath(id,ns);
  const innerM=.07,roughnessM=.000015;
  const segments=frames.slice(1).map(({center},i)=>({lengthM:length/ns,riseM:center.y-frames[i].center.y,
    innerM,roughnessM,outerM:radius*2,curved:id!=='straight',wallWmK:16,
    insideWm2K:500,outsideWm2K:12,ambientK:inlet.ambientK??293.15,insulated:inlet.insulated}));
  return {...solvePipe(segments,inlet,{densityKgM3:998,muPaS:.001,cpJKgK:4180}),innerM,roughnessM};
}
