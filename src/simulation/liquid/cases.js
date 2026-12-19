// 독립 Worker에서 고정 조건의 급수, 정지 수조와 기울임을 재생한다.
import {vessel,capacity} from './vessels.js';
import {experiment,cpuStep,prepare} from './engine.js';
import {measure} from './inventory.js';
import {emit} from './emitter.js';
import {theory,observation} from './validation.js';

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
export function* runCase(type,rate,model='pbf'){
  const c=vessel(type,0,.1);
  const s=experiment({cups:[c],fill:150,d:.005,capacity:2000,model});
  const expected=theory(c,s.unit*s.n);
  let until=rate?1+70/rate:10,elapsed=0,height=0,speed=0;
  const start=performance.now();
  while(s.time<until){
    const dt=prepare(s);
    if(rate){
      c.omega=s.time>=1?rate*Math.PI/180:0;
      c.a+=c.omega*dt;s.targets[0].a=c.a;
    }
    cpuStep(s,dt);measure(s);
    if(!rate&&s.time>=8){
      const obs=observation(s);
      height+=obs.height*dt;speed+=obs.speed*dt;elapsed+=dt;
    }
    if(rate&&s.inv.first&&s.time-s.inv.first.time>.1){
      const first=s.inv.first;
      if(s.inv.place[first.id-1]!==1){
        const angle=first.angle*180/Math.PI;
        return [type+' 첫 유출',angle.toFixed(2)+'° / 이론 '+expected.toFixed(2)+'°',Math.abs(angle-expected)<=5&&!s.inv.leaks];
      }
      s.inv.first=null;
    }
    if(s.step%12===0)yield type+' '+s.time.toFixed(2)+' / '+until+' s';
  }
  if(rate)return [type,'유출 미관측',false];
  const error=Math.abs(height/elapsed-s.n*s.unit*1e-6/(Math.PI*c.R*c.R));
  return [type+' 정지 수조', (error*1000).toFixed(2)+' mm 오차 · '+(speed/elapsed).toFixed(4)+' m/s · 누수 '+s.inv.leaks+
    ' · '+((performance.now()-start)/1000).toFixed(1)+'초 소요',error<=1.5*s.d&&speed/elapsed<=.02&&!s.inv.leaks];
}
