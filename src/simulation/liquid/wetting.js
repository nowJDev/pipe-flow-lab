// 벽 접선 성분과 액체 쪽 접촉각에서 목표 계면 법선을 구한다.
export function wetNormal(n,wall,theta){
  const norm=Math.hypot(...wall);
  if(!(norm>1e-8))return null;
  wall=wall.map(v=>v/norm);
  const dot=n.reduce((v,x,i)=>v+x*wall[i],0);
  const t=n.map((x,i)=>x-dot*wall[i]);
  const length=Math.hypot(...t);
  if(length<1e-6)return null;
  const a=theta*Math.PI/180;
  return wall.map((x,i)=>Math.cos(a)*x+Math.sin(a)*t[i]/length);
}

// 축대칭 액적의 r²+y² = 2 y₀ y + R²−y₀²를 최소제곱으로 맞춘다.
export function contactAngle(points){return fit(points).angle;}
function fit(points){
  const n=points.length;
  let sum=0,sy=0,sy2=0,syz=0;
  for(const [r,y] of points){
    const z=r*r+y*y;
    sum+=z;sy+=y;sy2+=y*y;syz+=y*z;
  }
  const center=(n*syz-sy*sum)/(2*(n*sy2-sy*sy));
  const r=Math.sqrt((sum-2*center*sy)/n+center*center);
  const angle=n>=4&&Math.abs(center)<r?Math.acos(-center/r)*180/Math.PI:null;
  const rms=angle==null?null:Math.sqrt(points.reduce((s,[x,y])=>s+(Math.hypot(x,y-center)-r)**2,0)/n);
  return {angle,rms,contactRadius:angle==null?null:Math.sqrt(r*r-center*center)};
}

// 50 ms마다 읽은 최근 5회가 2° 이내에서 정착해야 한다.
export function stableContact(values){
  const window=values.slice(-5);
  if(window.length<5||!window.every(Number.isFinite)||Math.max(...window)-Math.min(...window)>2)return null;
  return window.sort((a,b)=>a-b)[2];
}

import {kernel} from './neighbors.js';
// 수평 띠마다 16개 방위의 최외곽 반경 중앙값과 절반 밀도 등위점을 맞춘다.
export function contour(s){
  const rows=new Map(),points=[],iso=[];
  let speed=0,sectors=0;
  for(let i=0;i<s.n;i++){
    speed+=Math.hypot(s.u[i],s.v[i],s.w[i]);
    const y=s.y[i],x=s.x[i],z=s.z[i],r=Math.hypot(x,z);
    if(y<=s.d||!r)continue;
    const k=Math.floor(y/s.d),id=Math.floor((Math.atan2(z,x)+Math.PI)*8/Math.PI)%16;
    if(!rows.has(k))rows.set(k,new Map());
    const row=rows.get(k);
    if((row.get(id)?.[0]??0)<r)row.set(id,[r,y,x/r,z/r]);
  }
  for(const row of rows.values()){
    if(row.size<8)continue;
    sectors=Math.max(sectors,row.size);
    const [r,y,u,w]=[...row.values()].sort((a,b)=>a[0]-b[0])[row.size>>1];
    points.push([r,y]);
    const density=t=>{
      let sum=0;
      for(let i=0;i<s.n;i++){
        const q=1-((s.x[i]-t*u)**2+(s.y[i]-y)**2+(s.z[i]-t*w)**2)/(4*s.d*s.d);
        if(q>0)sum+=kernel*q**3;
      }
      return sum;
    };
    let a=Math.max(0,r-s.d),b=r+2*s.d;
    if(density(a)<.5||density(b)>.5)continue;
    for(let j=0;j<10;j++){
      const t=(a+b)/2;
      if(density(t)>.5)a=t;else b=t;
    }
    iso.push([(a+b)/2,y]);
  }
  return {...fit(points),iso:fit(iso),sectors,speed:speed/s.n};
}
function reliable(p,d){
  return p.contacts>0&&p.sectors>=8&&p.rms!=null&&p.rms<=.5*d&&p.converged&&Number.isFinite(p.angle);
}
export function contactResult(rows,d,theta){
  const first=rows.find(p=>Math.abs(p.time-.1)<1e-8);
  const settled=equilibrium(rows,d);
  if(!first||!reliable(first,d)||settled==null)return null;
  return Math.abs(settled-theta)<=10&&Math.abs(first.angle-theta)<=10;
}
export function equilibrium(rows,d){
  const last=rows.slice(-5);
  return stableContact(last.map((p,i)=>reliable(p,d)&&p.speed<=.01&&(!i||Math.abs(p.time-last[i-1].time-.05)<1e-8)?p.angle:null));
}

export function classifyContact(rows,d,targetDeg){
  const initial=rows.find(p=>Math.abs(p.time-.1)<1e-8);
  const first=initial&&reliable(initial,d)?initial.angle:null;
  const settled=equilibrium(rows,d),valid=rows.filter(p=>reliable(p,d));
  let lineSpeed=null;
  const advancing=[],receding=[];
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i];
    lineSpeed=null;
    if(!reliable(a,d)||!reliable(b,d)||![a.contactRadius,b.contactRadius].every(Number.isFinite)||!(b.time>a.time))continue;
    lineSpeed=(b.contactRadius-a.contactRadius)/(b.time-a.time);
    if(lineSpeed>0)advancing.push(b.angle);
    if(lineSpeed<0)receding.push(b.angle);
  }
  const error=first==null||settled==null?null:Math.max(Math.abs(first-targetDeg),Math.abs(settled-targetDeg));
  return {first,equilibrium:settled,lineSpeed,validCount:valid.length,advancing,receding,dynamicValidated:null,
    passed:error===null?null:error<=10,longTerm:error===null?null:error<=5};
}
