// 격자 초기 충전과 체적 유량 기반 급수를 처리한다.
import {reachable} from './geometry/regions.js';
import {model} from './geometry/compile.js';
import {add,timedPBF} from './particles.js';
import {world,lip,radius} from './vessels.js';
import {sweep,contains} from './boundaries.js';

export function fill(s,ml,c=s.cups[0]){
  const wanted=Math.round(ml/s.unit),d=s.d,r=d/2,m=Math.ceil((c.R+.012)/d);
  let seed=17,count=0;
  if(c.shape){
    const spec=model(c.type),[l,b,n,h,t,f]=c.bounds;
    const zones=reachable(spec);
    for(let y=b+r;y<t&&count<wanted;y+=d){
      const layer=[];
      for(let x=l+r;x<h;x+=d)for(let z=n+r;z<f;z+=d){
        const X=x*1000,Y=y*1000,Z=z*1000;
        if(!zones.has(spec.region(X,Y,Z))||spec.fill&&!spec.fill(X,Y,Z)||spec.wall(X,Y,Z)<r*1000-1e-6)continue;
        layer.push([seed=seed*16807%2147483647,world(c,x,y,z)]);
      }
      layer.sort((a,b)=>a[0]-b[0]);
      for(const [,p] of layer){
        if(count>=wanted||add(s,...p)<0)break;
        count++;
      }
    }
    s.initial=count;s.shortfall=Math.max(0,ml-count*s.unit);
    return count;
  }
  for(let y=r;y<=lip(c,0)-r+1e-9&&count<wanted;y+=d){
    const layer=[];
    for(let a=-m;a<=m;a++)for(let b=-m;b<=m;b++){
      const x=a*d,z=b*d,t=Math.atan2(z,x);
      if(Math.hypot(x,z)+r>radius(c,y,t)+1e-9)continue;
      const p=world(c,x,y,z);
      if(!sweep(c,p,p,r-1e-8))layer.push([seed=seed*16807%2147483647,p]);
    }
    layer.sort((a,b)=>a[0]-b[0]);
    for(const [,p] of layer){
      if(count>=wanted||add(s,...p)<0)break;
      count++;
    }
  }
  s.initial=count;s.shortfall=Math.max(0,ml-count*s.unit);
  return count;
}
// 각 동심원에서 서로 반대인 후보를 번갈아 골라 횡방향 편향을 줄인다.
export function disk(d){
  const points=[[0,0]],r=.008-d/2;
  for(let radius=r;radius>=.848*d;radius-=.87*d){
    const n=Math.floor(Math.PI/Math.asin(.85*d/(2*radius)));
    for(let i=0;i<n;i++){
      const angle=(Math.floor(i/2)+(i%2)*Math.ceil(n/2))*2*Math.PI/n;
      points.push([radius*Math.cos(angle),radius*Math.sin(angle)]);
    }
  }
  return points;
}
export function emit(s,dt){
  if(!s.pour||!s.rate)return;
  const d=s.d,nozzle=s.spots??=disk(d);
  // 새 모드는 노즐 잔여량과 요청·미공급량을 pL로 누적하고 공개 상태만 mL로 바꾼다.
  const integer=timedPBF(s)||!!s.dose,scale=integer?1e9:1;
  const convert=ml=>integer?Math.round((ml||0)*scale):(ml||0);
  const unit=convert(s.unit);
  const raw=timedPBF(s)?s.rate*Math.round(dt*1e6)*1000:integer?Math.round(s.rate*dt*scale):s.rate*dt;
  const added=s.dose?Math.min(raw,s.dose.left):raw;
  const requested=convert(s.requestedMl)+added;
  if(integer&&!Number.isSafeInteger(requested))throw RangeError('급수 정수 범위 초과');
  s.requestedMl=requested/scale;
  let remaining=convert(s.remainder)+added;
  const speed=s.rate*1e-6/(Math.PI*.008**2);
  while(remaining+(integer?0:unit*1e-9)>=unit){
    let ok=false;
    for(let j=0;j<nozzle.length;j++){
      const [a,offset]=nozzle[(s.cursor||0)%nozzle.length];
      s.cursor=(s.cursor||0)+1;
      const lag=Math.min(dt,Math.max(0,dt-(remaining-unit)/scale/s.rate));
      const z=(s.nozzleZ??0)+offset;
      const p=[s.nozzle+a,s.height-.006+speed*lag,z];
      if(s.cups.some(c=>sweep(c,p,p,d*.5)))continue;
      let free=true;
      for(let i=s.n-1;i>=0;i--)if((s.y[i]-p[1])**2+(s.x[i]-p[0])**2+(s.z[i]-z)**2<.72*d*d){free=false;break;}
      if(free&&add(s,...p,0,-s.rate*1e-6/(Math.PI*.008**2))>=0){
        if(s.inv){
          s.inv.place[s.n-1]=s.cups.findIndex(c=>contains(c,...p))+1;
          s.inv.origin[s.n-1]=0;
        }
        s.stream[s.n-1]=s.streamId||1;
        remaining=Math.max(0,remaining-unit);s.created=(s.created||0)+1;ok=true;break;
      }
    }
    if(!ok){
      s.pour=false;
      s.block=s.n>=s.capacity?'입자 한도 도달':'노즐 막힘';
      s.unsent=(convert(s.unsent)+Math.floor(remaining/unit)*unit)/scale;
      remaining%=unit;break;
    }
  }
  s.remainder=remaining/scale;
  if(s.dose){
    s.dose={...s.dose,left:s.dose.left-added};
    if(!s.dose.left)s.pour=false;
  }
}
