// 독립 Worker에서 고정 조건의 급수, 정지 수조와 기울임을 재생한다.
import {vessel,capacity} from './vessels.js';
import {experiment,cpuStep,prepare} from './engine.js';
import {measure} from './inventory.js';
import {project} from './boundaries.js';
import {stepPBF} from './pbf.js';
import {emit} from './emitter.js';
import {tiltTrial} from './motion.js';
import {spillAngle,firstOverflow,observation,settled,wallStats,restReport} from './validation.js';

export function basic(){
  const result=[];
  for(const type of ['glass','tall','paper']){
    const c=vessel(type);
    let v=0;
    for(let j=1;j<c.profile.length;j++){
      const [a,r]=c.profile[j-1],[b,R]=c.profile[j];
      v+=Math.PI*(b-a)*(r*r+r*R+R*R)/3;
    }
    const error=100*Math.abs(capacity(c)/(v*1e6)-1);
    result.push([type+' 용량',error.toFixed(4)+'%',error<=.5]);
  }
  const s=experiment({cups:[vessel('glass')],fill:0,d:.005,capacity:2000,height:.16,nozzle:0,rate:50});
  s.pour=true;
  for(let i=0;i<3000;i++){
    emit(s,.001);
    for(let j=0;j<s.n;j++){s.v[j]-=.00981;s.y[j]+=.001*s.v[j];}
  }
  result.push(['3초 자유 급수',(s.n*s.unit).toFixed(3)+' mL',s.pour&&Math.abs(s.n*s.unit-150)<s.unit]);
  return result;
}
// 원통 정지 수조 전용이다. 이웃이 부족한 자유면의 인공 응집만 완화한다.
// 직전 밀도 평가의 후보 쌍에서 현재 거리를 다시 계산하고 같은 질량끼리 반대로 민다.
export function separateSurface(s){
  const {list,n,d,x,y,z,dx,dy,dz,rho,solid}=s;
  if(!list)return;
  dx.fill(0,0,n);dy.fill(0,0,n);dz.fill(0,0,n);
  for(let k=0;k<list.count;k++){
    const i=list.a[k],j=list.b[k];
    if(Math.min(rho[i],rho[j])>.95||solid[i]+solid[j]>.02)continue;
    const a=x[i]-x[j],b=y[i]-y[j],c=z[i]-z[j];
    const r=Math.sqrt(a*a+b*b+c*c)/d;
    if(r>=1||r<1e-6)continue;
    const scale=.18*(1/r-1);
    dx[i]+=scale*a;dy[i]+=scale*b;dz[i]+=scale*c;
    dx[j]-=scale*a;dy[j]-=scale*b;dz[j]-=scale*c;
  }
  for(let i=0;i<n;i++){x[i]+=dx[i];y[i]+=dy[i];z[i]+=dz[i];}
}
function projectRest(s){
  separateSurface(s);
  project(s,true);
}

export function* runCase(type,rate,model='pbf',{d=.005,smooth=.18,iterations=4,wait=false,volumeMap=false,rimRadius=0,clearance=d*.5,mapResolution=4,baselineBias,regularized=false}={}){
  if(regularized&&(rate||model!=='pbf'||!['glass','tall'].includes(type)))
    throw RangeError('자유면 보정 시험은 원통 정지 PBF에만 적용합니다.');
  const c=vessel(type,0,.1);
  if(rimRadius)c.rimRadius=rimRadius;
  const s=experiment({cups:[c],fill:150,d,capacity:Math.ceil(.00015/d**3)+1,model,smooth,iterations,volumeMap,clearance,mapResolution,recordCompression:true,recordPorts:!!rate});
  const expected=spillAngle(c,s.unit*s.n);
  const poses=[{time:0,a:c.a}];
  const samples=[],actualMl=s.n*s.unit;
  let balance=0,maxCompression=0;
  s.rotationStart=rate&&wait?Infinity:1;
  let until=rate?1+70/rate:10,elapsed=0,height=0,speed=0;
  const start=performance.now();
  while(s.time<until){
    const stop=Number.isFinite(s.rotationStart)?s.rotationStart:5;
    if(stop>s.time&&stop-s.time<1e-12)s.time=stop;
    const from=s.time;
    const dt=prepare(s,1,Math.min(regularized?1/480:Infinity,from<stop?stop-from:Infinity));
    if(dt<1e-6)return [type,'안정 시간 간격 미달',false,
      {time:s.time,actualMl,maxCompression,balance,dt,speed:s.maxSpeed,volumeMap}];
    if(rate)tiltTrial(s,rate,dt);
    if(regularized)stepPBF(s,dt,projectRest);
    else cpuStep(s,dt);
    measure(s);
    maxCompression=Math.max(maxCompression,s.compression);
    if(!Number.isFinite(s.rotationStart)){
      const converged=s.df?s.df.volume.ok&&s.df.divergence.ok:s.compression<=.02;
      if(settled(samples,{...observation(s),time:s.time,converged},d)){
        s.rotationStart=s.time;until=s.time+70/rate;
      }else if(s.time>=5)return [type,'미정착',false,{actualMl,expected,maxCompression}];
    }
    balance=Math.max(balance,Math.abs(s.initial-s.inv.counts.reduce((x,y)=>x+y,0)));
    if(!rate){
      const stats=wallStats(s);
      samples.push({...stats,d,time:s.time,step:s.step,before:s.preCompression,compression:s.compression,balance,leaks:s.inv.leaks,
        converged:s.df?s.df.volume.ok&&s.df.divergence.ok:s.compression<=.02,speed:observation(s).speed});
    }
    if(!rate&&s.time>=8){
      const obs=observation(s);
      height+=obs.height*dt;speed+=obs.speed*dt;elapsed+=dt;
    }
    if(rate){
      poses.push({time:s.time,a:c.a});
      const first=s.inv.portEvents?.length?firstOverflow(s.inv.portEvents,poses,s.rotationStart):null;
      if(first){
        const angle=first.angle*180/Math.PI;
        return [type+' 첫 유출',angle.toFixed(2)+'° / 이론 '+expected.toFixed(2)+'° · 수지 '+balance+' · 누수 '+s.inv.leaks,
          Math.abs(angle-expected)<=5&&!s.inv.leaks&&!balance?null:false,
          {angle,expected,rate,d,iterations,smooth,rimRadius,clearance,actualMl,rotationStart:s.rotationStart,maxCompression,
            angularPass:Math.abs(angle-expected)<=5,sweepPass:null,balance,leaks:s.inv.leaks,port:first.key,reentered:first.reentered,time:first.time,id:first.id}];
      }
    }
    if(s.step%12===0)yield type+' '+s.time.toFixed(2)+' / '+until+' s';
  }
  if(rate)return [type,'유출 미관측',false,{actualMl,expected,rotationStart:s.rotationStart,balance}];
  const rest=restReport(samples,c,actualMl,baselineBias);
  const error=Math.abs(height/elapsed-s.n*s.unit*1e-6/(Math.PI*c.R*c.R));
  return [type+' 정지 수조', (error*1000).toFixed(2)+' mm 오차 · '+(speed/elapsed).toFixed(4)+' m/s · 누수 '+s.inv.leaks+
    ' · '+((performance.now()-start)/1000).toFixed(1)+'초 소요',rest.passed,
    {volumeMap,regularized,rest,mapResolution,d,clearance,iterations,smooth,actualMl,remainingMl:s.inv.counts[1]*s.unit,maxCompression,balance,
      expectedHeight:actualMl*1e-6/(Math.PI*c.R*c.R),...wallStats(s)}];
}

// 직전 기준 실행의 같은 물량·격자에서 측정한 벽 편향만 비교에 허용한다.
export function* restComparison(type){
  const baseline=yield* runCase(type,0);
  const prior=baseline[3];
  if(!prior?.rest?.complete||!prior.rest.conserved||!Number.isFinite(prior.bias[0]))
    return [type+' 정밀 PBF','기준 수조 불완전',false,{prior}];
  const trial=yield* runCase(type,0,'pbf',{
    // 한 입자의 부피 d³와 같은 구의 반지름으로 벽의 배제 거리를 정한다.
    regularized:true,iterations:10,smooth:.4,baselineBias:prior.bias[0],
    clearance:prior.d*Math.cbrt(3/(4*Math.PI)),
  });
  const data=trial[3],rest=data?.rest;
  if(!rest||data.actualMl!==prior.actualMl||data.d!==prior.d)
    return [type+' 정밀 PBF','비교 조건 불일치',false,{prior,data}];
  const level=rest.settled?'중앙 수위 오차 '+rest.errorPercent.toFixed(2)+'%':'미정착';
  return [type+' 정밀 PBF',level+' · 최대 압축 '+(rest.maxCompression*100).toFixed(2)+'%',
    rest.passed,{...data,prior}];
}
