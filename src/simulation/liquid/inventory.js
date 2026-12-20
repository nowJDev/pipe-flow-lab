// 입자별 마지막 소속과 출발점을 추적해 유량, 전달량, 질량 수지를 구한다.
import {model} from './geometry/compile.js';
import {observe,flows,openings} from './ports.js';
import {fields} from './particles.js';
import {local,lip,radius} from './vessels.js';

export function measure(s){
  const inv=s.inv??={place:new Uint8Array(s.capacity),origin:new Uint8Array(s.capacity),events:[],
    tracks:[new Map(),new Map()],flux:{},transfer:0,returned:0,leaks:0,first:null};
  const {place,origin,events}=inv;
  const counts=[0,0,0,0],zones={};
  const guide=s.action?.guide;
  inv.guideCounts=guide?{inside:0,due:0,miss:0}:null;
  const rims=s.recordPorts?s.cups.map(c=>c.shape?null:{ports:openings(c),region:()=>''}):null;
  for(let i=0;i<s.n;i++){
    const old=place[i];
    let dest=s.y[i]<=.006?3:0;
    let opening=false;
    for(let k=0;k<s.cups.length;k++){
      const c=s.cups[k];
      const [x,y,z]=local(c,s.x[i],s.y[i],s.z[i]);
      if(c.shape){
        const spec=model(c.type);
        const {zone,exited}=observe(inv,k,s.id[i],spec,[x*1000,y*1000,z*1000],s.d,s.time,s.unit,s.recordPorts?c:null);
        if(zone){
          dest=k+1;
          const id=(k?'B.':'A.')+zone;
          zones[id]=(zones[id]||0)+s.unit;
        }
        if(old===k+1)opening=exited;
        continue;
      }
      if(rims)observe(inv,k,s.id[i],rims[k],[x*1000,y*1000,z*1000],s.d,s.time,s.unit,c);
      const t=Math.atan2(z,x),h=lip(c,t);
      const above=y-h;
      const side=x*x+z*z<=radius(c,y,t)**2;
      if(y>=0&&side&&above<(old===k+1?.25:-.25)*s.d)dest=k+1;
      if(old===k+1)opening=above>=-.3*s.d;
    }
    if(old!==dest&&s.step+s.time>0){
      if(old===1||old===2){
        if(!opening)inv.leaks++;
        else{
          events.push([s.time,-old]);
          origin[i]=old;
          if(old===1)inv.first??={angle:s.cups[0].a,time:s.time,id:s.id[i]};
        }
      }
      if(dest===1||dest===2){
        events.push([s.time,dest]);
        if(origin[i]===1&&dest===2)inv.transfer++;
        if(origin[i]===2&&dest===1)inv.returned++;
        origin[i]=0;
      }
    }
    if(!dest&&guide){
      const h=s.y[i]-guide.y,r=Math.hypot(s.x[i]-guide.x,s.z[i]-guide.z);
      const limit=guide.neck+Math.max(0,h-guide.stem)*(guide.top-guide.neck)/(guide.height-guide.stem);
      if(h>=0&&h<=guide.height&&r<=limit){
        inv.guideCounts.inside++;
        if(h+.05*s.v[i]-.00125*s.g<=0)inv.guideCounts.due++;
      }else if(h<0||r>guide.top)inv.guideCounts.miss++;
    }
    place[i]=dest;counts[dest]++;
  }
  inv.counts=counts;inv.zones=zones;
  while(events.length&&events[0][0]<s.time-.25)events.shift();
}
export function drain(s){
  let j=0;
  for(let i=0;i<s.n;i++){
    if(s.inv.place[i]===3){for(const map of s.inv.tracks)map.delete(s.id[i]);s.drained++;continue;}
    if(i!==j){
      s.classes[j]=s.classes[i];
      for(const k of [...fields,'id','phase','stream'])s[k][j]=s[k][i];
      s.inv.place[j]=s.inv.place[i];s.inv.origin[j]=s.inv.origin[i];
    }
    j++;
  }
  s.inv.place.fill(0,j);s.inv.origin.fill(0,j);
  s.classes.length=j;s.n=j;measure(s);
}
export function totals(s){
  const {counts,events,leaks,transfer,returned}=s.inv;
  const expected=s.initial+s.created;
  const delta=Math.abs(counts.reduce((a,b)=>a+b,s.drained)-expected);
  const [air,a,b,tray]=counts.map(n=>n*s.unit);
  const flow=k=>s.time?events.filter(e=>e[1]===k).length*s.unit/Math.min(s.time,.25):null;
  return {flows:flows(s.inv,s.time,s.unit),zones:s.inv.zones,a,b,air,tray,drained:s.drained*s.unit,transfer:transfer*s.unit,returned:returned*s.unit,
    outA:flow(-1),inB:flow(2),inA:flow(1),outB:flow(-2),leaks,error:expected?delta*100/expected:null,
    residual:delta*s.unit,expected:expected*s.unit};
}
