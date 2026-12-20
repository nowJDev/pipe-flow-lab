// 같은 승인 입자에서 자유 낙하 구간의 정사영 행 공백을 비교한다.
import {experiment,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {measure} from '../src/simulation/liquid/inventory.js';
import {updateClasses} from '../src/simulation/liquid/classification.js';
import {ellipsoid,freeJet,principalJet} from '../src/simulation/liquid/optics.js';
import {homes} from '../src/simulation/liquid/controls.js';

const cups=homes(['glass','beaker']);
const s=experiment({cups,d:.005,capacity:3000,mode:'realtime',model:'pbf',fill:0,height:.17,nozzle:cups[0].x,rate:50});
s.pour=true;
const [,top,bottom]=freeJet(s),rows=Math.floor((top-bottom)*1000);
function gaps(candidate){
  const covered=new Uint8Array(rows);
  for(let i=0;i<s.n;i++){
    const offsets=[];
    const jet=s.classes[i].value===1;
    if(candidate&&jet&&s.y[i]>bottom){
      for(let j=0;j<s.n;j++){
        if(j===i||s.stream[i]!==s.stream[j]||s.classes[j].value!==1||s.y[j]<=bottom)continue;
        const v=[s.x[j]-s.x[i],s.y[j]-s.y[i],s.z[j]-s.z[i]];
        if(Math.hypot(...v)<=2*s.d)offsets.push(v);
      }
    }
    const e=candidate&&jet&&s.y[i]>bottom?principalJet(offsets,s.d):
      ellipsoid(jet?[s.u[i],s.v[i],s.w[i]]:[0,0,0],s.d);
    const r=Math.sqrt(e.short**2+(e.long**2-e.short**2)*e.axis[1]**2);
    const y=s.y[i]-bottom;
    for(let j=0;j<rows;j++)if(Math.abs(y-(j+.5)*.001)<=r)covered[j]=1;
  }
  let gap=0,longest=0,empty=0;
  for(const value of covered){
    if(value)gap=0;else{gap++;empty++;}
    longest=Math.max(longest,gap);
  }
  return {empty,longest};
}
function step(until){
  while(until-s.time>=1e-6){
    const dt=cpuAdvance(s,until-s.time);
    if(!dt||!s.pour)throw Error(s.block||'급수 정지');
    measure(s);updateClasses(s,dt);
  }
}
while(!s.inv.counts[1]&&s.time<1)step(s.time+.001);
if(!s.inv.counts[1])throw Error('용기 도달 미관측');
const arrival=s.time;
const results=[false,true].map(candidate=>({candidate,empty:0,longest:0}));
for(let i=20;i<=50;i++){
  step(arrival+i*.01);
  for(const result of results){
    const {empty,longest}=gaps(result.candidate);
    result.empty+=empty;result.longest=Math.max(longest,result.longest);
  }
}
console.log(JSON.stringify({arrival,frames:31,rows,results}));
