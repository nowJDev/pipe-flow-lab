// 독립 Worker에서 고정 조건의 급수, 정지 수조와 기울임을 재생한다.
import {vessel,capacity} from './vessels.js';
import {experiment,cpuStep,prepare} from './engine.js';
import {measure} from './inventory.js';
import {emit} from './emitter.js';
import {tiltTrial} from './motion.js';
import {spillAngle,keepCrossing,observation,settled,wallStats} from './validation.js';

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
export function* runCase(type,rate,model='pbf',{d=.005,smooth=.18,iterations=4,wait=false,volumeMap=false,rimRadius=0,clearance=d*.5}={}){
  const c=vessel(type,0,.1);
  if(rimRadius)c.rimRadius=rimRadius;
  const s=experiment({cups:[c],fill:150,d,capacity:Math.ceil(.00015/d**3)+1,model,smooth,iterations,volumeMap,clearance});
  const expected=spillAngle(c,s.unit*s.n);
  const pending=new Map();
  const samples=[],actualMl=s.n*s.unit;
  let balance=0,maxCompression=0;
  s.rotationStart=rate&&wait?Infinity:1;
  let until=rate?1+70/rate:10,elapsed=0,height=0,speed=0;
  const start=performance.now();
  while(s.time<until){
    const stop=Number.isFinite(s.rotationStart)?s.rotationStart:5;
    if(stop>s.time&&stop-s.time<1e-12)s.time=stop;
    const from=s.time,before=c.a;
    const dt=prepare(s,1,from<stop?stop-from:Infinity);
    if(dt<1e-6)return [type,'안정 시간 간격 미달',false,
      {time:s.time,actualMl,maxCompression,balance,dt,speed:s.maxSpeed,volumeMap}];
    if(rate)tiltTrial(s,rate,dt);
    cpuStep(s,dt);measure(s);
    maxCompression=Math.max(maxCompression,s.compression);
    if(!Number.isFinite(s.rotationStart)){
      const converged=s.df?s.df.volume.ok&&s.df.divergence.ok:s.compression<=.02;
      if(settled(samples,{...observation(s),time:s.time,converged},d)){
        s.rotationStart=s.time;until=s.time+70/rate;
      }else if(s.time>=5)return [type,'미정착',false,{actualMl,expected,maxCompression}];
    }
    balance=Math.max(balance,Math.abs(s.initial-s.inv.counts.reduce((x,y)=>x+y,0)));
    if(!rate&&s.time>=8){
      const obs=observation(s);
      height+=obs.height*dt;speed+=obs.speed*dt;elapsed+=dt;
    }
    if(rate){
      const ca=Math.cos(c.a),sa=Math.sin(c.a),cb=Math.cos(before),sb=Math.sin(before);
      let first=null;
      for(let i=0;i<s.n;i++){
        const next=(s.x[i]-c.x)*sa+(s.y[i]-c.y)*ca-c.H;
        if(next<0&&!pending.has(s.id[i]))continue;
        const prev=(s.oldX[i]-c.x)*sb+(s.oldY[i]-c.y)*cb-c.H;
        if(prev<=0&&next>0){
          const f=-prev/(next-prev);
          const oldX=(s.oldX[i]-c.x)*cb-(s.oldY[i]-c.y)*sb;
          const newX=(s.x[i]-c.x)*ca-(s.y[i]-c.y)*sa;
          if(Math.hypot(oldX+f*(newX-oldX),s.oldZ[i]+f*(s.z[i]-s.oldZ[i])-c.z)>c.R)continue;
        }
        const hit=keepCrossing(pending,s.id[i],from,s.time,before,c.a,prev,next);
        if(hit&&(!first||hit.time<first.time))first=hit;
      }
      if(first){
        const angle=first.angle*180/Math.PI;
        return [type+' 첫 유출',angle.toFixed(2)+'° / 이론 '+expected.toFixed(2)+'° · 수지 '+balance+' · 누수 '+s.inv.leaks,
          Math.abs(angle-expected)<=5&&!s.inv.leaks&&!balance,
          {angle,expected,rate,d,iterations,smooth,rimRadius,clearance,actualMl,rotationStart:s.rotationStart,maxCompression,balance,leaks:s.inv.leaks,time:first.time,id:first.id}];
      }
    }
    if(s.step%12===0)yield type+' '+s.time.toFixed(2)+' / '+until+' s';
  }
  if(rate)return [type,'유출 미관측',false,{actualMl,expected,rotationStart:s.rotationStart,balance}];
  const error=Math.abs(height/elapsed-s.n*s.unit*1e-6/(Math.PI*c.R*c.R));
  return [type+' 정지 수조', (error*1000).toFixed(2)+' mm 오차 · '+(speed/elapsed).toFixed(4)+' m/s · 누수 '+s.inv.leaks+
    ' · '+((performance.now()-start)/1000).toFixed(1)+'초 소요',error<=1.5*s.d&&speed/elapsed<=.02&&!s.inv.leaks,
    {volumeMap,actualMl,remainingMl:s.inv.counts[1]*s.unit,maxCompression,balance,
      expectedHeight:actualMl*1e-6/(Math.PI*c.R*c.R),...wallStats(s)}];
}
