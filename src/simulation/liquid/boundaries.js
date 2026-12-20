// 열린 용기의 로컬 거리와 움직이는 벽 접촉을 계산한다.
import {matrix,rotation,poseAt} from './pose.js';
import {local,lip,radius} from './vessels.js';

import {model} from './geometry/compile.js';
import {contact,crosses,blocked,volumeField} from './geometry/distance.js';

export function contains(c,X,Y,Z){
  const [x,y,z]=local(c,X,Y,Z),t=Math.atan2(z,x);
  if(c.shape)return !!model(c.type).region(x*1000,y*1000,z*1000);
  return y>=0&&y<=lip(c,t)&&x*x+z*z<=radius(c,y,t)**2;
}
export function wallVelocity(c,x,y,z=c.z){
  if(c.spin&&!(c.omega&&c.spin.every(v=>v===0))){
    const [i,j,k]=c.spin;
    return [(c.u||0)+j*(z-c.z)-k*(y-c.y),(c.v||0)+k*(x-c.x)-i*(z-c.z),(c.w||0)+i*(y-c.y)-j*(x-c.x)];
  }
  return [(c.u||0)+(c.omega||0)*(y-c.y),(c.v||0)-(c.omega||0)*(x-c.x),c.w||0];
}

function box(a,b){return a<=0||b<=0?Math.max(a,b):Math.sqrt(a*a+b*b);}
export {distance as wallDistance};
function distance(c,x,y,z){
  if(c.shape)return .001*model(c.type).wall(x*1000,y*1000,z*1000);
  const t=c.type==='beaker'||c.type==='square'?Math.atan2(z,x):0;
  const H=lip(c,t),r=Math.sqrt(x*x+z*z);
  const h=Math.max(0,Math.min(H,y));
  const radial=r-radius(c,h,t)-.001;
  let d=box(Math.abs(radial)-.001,Math.max(y-H,-y));
  if(c.rimRadius)d=Math.min(d,Math.hypot(radial,y-H)-c.rimRadius);
  if(c.type==='paper'||c.type==='wine'||c.type==='bottle'||c.type==='mug'){
    // 단면의 경사면 끝점도 최근접 후보에 넣는다.
    const p=c.profile;
    for(let j=1;j<p.length;j++){
      const a=p[j-1],b=p[j],dh=b[0]-a[0],dr=b[1]-a[1];
      const q=Math.max(0,Math.min(1,((y-a[0])*dh+(r-a[1]-.001)*dr)/(dh*dh+dr*dr)));
      const dy=y-a[0]-q*dh,dx=r-a[1]-.001-q*dr;
      d=Math.min(d,Math.sqrt(dy*dy+dx*dx)-.001);
    }
  }
  if(c.type==='mug'&&x<-.03){
    const pts=[[-.035,.066],[-.061,.066],[-.069,.045],[-.06,.021],[-.035,.016]];
    for(let i=1;i<pts.length;i++){
      const [a,b]=pts[i-1],u=pts[i][0]-a,v=pts[i][1]-b;
      const q=Math.max(0,Math.min(1,((x-a)*u+(y-b)*v)/(u*u+v*v)));
      d=Math.min(d,Math.hypot(x-a-q*u,y-b-q*v,z)-.005);
    }
  }
  if(c.type==='wine')d=Math.min(d,box(r-.005,Math.max(-.052-y,y)),box(r-.031,Math.abs(y+.053)-.002));
  return Math.min(d,box(r-radius(c,0,t)-.002,Math.abs(y+.002)-.002));
}
export function sweep(c,a,b,r=0){
  const n=Math.max(1,Math.ceil(Math.hypot(...a.map((v,k)=>v-b[k]))/.001));
  if(c.shape&&n>12&&crosses(c,local(c,...a),local(c,...b)))return true;
  for(let j=0;j<=n;j++)if(distance(c,...local(c,...a.map((v,k)=>v+(b[k]-v)*j/n)))<=r)return true;
  return false;
}
// 이동 제한을 넘긴 예측이나 보정은 직전 위치부터 벽 두께보다 잘게 나눈다.
function clipSegment(s,i){
  const a=s.oldX[i],b=s.oldY[i],c=s.oldZ[i];
  const u=s.x[i]-a,v=s.y[i]-b,w=s.z[i]-c;
  const l2=u*u+v*v+w*w;
  if(l2<.25*s.d*s.d)return;
  const steps=Math.ceil(Math.sqrt(l2)/Math.min(.001,.4*s.d));
  if(!Number.isFinite(steps)||steps>4096)throw Error('입자 이동 한도 초과 · ID '+s.id[i]);
  for(let j=1;j<=steps;j++){
    const q=j/steps,X=a+u*q,Y=b+v*q,Z=c+w*q;
    for(const cup of s.cups){
      if(distance(cup,...local(cup,X,Y,Z))<(s.clearance??s.d*.5)-1e-7){
        s.x[i]=X;s.y[i]=Y;s.z[i]=Z;return;
      }
    }
  }
}
export function project(s,checkMotion=false){
  const {d,n,x,y,z}=s,r=s.clearance??d*.5;
  const field=s.volumeMap?(s.volumeField??={
    maps:s.cups.map(c=>volumeField(d,(x,y,z)=>distance(c,x,y,z),['glass','tall'].includes(c.type))),
    floor:volumeField(d,(_,y)=>y,false),
    b:new Float32Array(s.capacity),x:new Float32Array(s.capacity),y:new Float32Array(s.capacity),z:new Float32Array(s.capacity),
  }):null;
  const side=s.side??=new Uint8Array(s.capacity);
  const caches=s.wallCaches??=s.cups.map(c=>c.shape?{
    x:new Float32Array(s.capacity),y:new Float32Array(s.capacity),z:new Float32Array(s.capacity),
    dist:new Float32Array(s.capacity),wall:model(c.type).wall,
  }:null);
  s.separated??=(i,j)=>{
    for(let k=0;k<caches.length;k++)if(caches[k]&&blocked(caches[k],i,j,d))return true;
    return side[i]!==side[j]&&s.cups.some(c=>!c.shape&&sweep(c,[x[i],y[i],z[i]],[x[j],y[j],z[j]]));
  };
  for(let i=0;i<n;i++){
    if(checkMotion)clipSegment(s,i);
    side[i]=0;
    s.solid[i]=0;
    if(field){
      field.b[i]=field.x[i]=field.y[i]=field.z[i]=0;
      if(y[i]<2*d)[field.b[i],,field.y[i]]=field.floor(0,Math.max(r,y[i]),0);
    }
    const floor=y[i];
    if(floor<1.4*d){
      y[i]=Math.max(floor,r);
      hit(s,i,floor,0,1,0);
    }
    if(Math.abs(x[i])>.28-r){s.u[i]=0;x[i]=Math.sign(x[i])*(.28-r);}
    if(Math.abs(z[i])>.18-r){s.w[i]=0;z[i]=Math.sign(z[i])*(.18-r);}
  }
  for(const [k,c] of s.cups.entries()){
    const C=Math.cos(c.a),S=Math.sin(c.a),pad=field?2*d:1.4*d;
    const extent=(c.type==='mug'?.08:c.R+.016)+pad;
    for(let i=0;i<n;i++){
      const cache=caches[k];
      if(cache)cache.dist[i]=Infinity;
      const [X,Y,Z]=local(c,x[i],y[i],z[i]);
      if(Math.abs(Z)>extent)continue;
      if(Math.abs(X)>extent||Y>c.H+pad||Y< -c.base-pad)continue;
      const t=c.type==='square'||c.type==='beaker'?Math.atan2(Z,X):0;
      if(!c.shape&&Y>=0&&Y<lip(c,t)&&X*X+Z*Z<radius(c,Y,t)**2)side[i]=k+1;
      const f=distance(c,X,Y,Z);
      if(cache){
        cache.x[i]=X;cache.y[i]=Y;cache.z[i]=Z;cache.dist[i]=Math.max(f,r);
      }
      if(f>=pad)continue;
      const e=.00001;
      let a=distance(c,X+e,Y,Z)-distance(c,X-e,Y,Z);
      let b=distance(c,X,Y+e,Z)-distance(c,X,Y-e,Z);
      let h=distance(c,X,Y,Z+e)-distance(c,X,Y,Z-e);
      if(c.shape&&a*a+b*b+h*h<1e-17)[a,b,h]=contact(c,X,Y,Z).normal;
      const inv=1/Math.sqrt(a*a+b*b+h*h||1);
      let nx=(a*C+b*S)*inv,ny=(b*C-a*S)*inv,nz=h*inv;
      if(c.rx||c.ry){
        const m=matrix(c);
        nx=(a*m[0]+b*m[4]+h*m[8])*inv;ny=(a*m[1]+b*m[5]+h*m[9])*inv;nz=(a*m[2]+b*m[6]+h*m[10])*inv;
      }
      const step=Math.max(0,r-f);
      x[i]+=nx*step;y[i]+=ny*step;z[i]+=nz*step;
      if(y[i]<r)y[i]=r;
      if(field){
        const [b,u,v,w]=field.maps[k](...local(c,x[i],y[i],z[i]));
        const m=matrix(c);
        field.b[i]+=b;
        field.x[i]+=m[0]*u+m[4]*v+m[8]*w;
        field.y[i]+=m[1]*u+m[5]*v+m[9]*w;
        field.z[i]+=m[2]*u+m[6]*v+m[10]*w;
      }
      if(f<1.4*d)hit(s,i,f,nx,ny,nz,c);
    }
  }
}
function hit(s,i,f,a,b,h,c){
  const w=.205*Math.min(1,(1.4-f/s.d)/.9)**2;
  if(s.solid[i]>w)return;
  s.solid[i]=w;s.nx[i]=a;s.ny[i]=b;s.nz[i]=h;
  if(c?.spin){
    [s.wallU[i],s.wallV[i],s.wallW[i]]=wallVelocity(c,s.x[i],s.y[i],s.z[i]);
    return;
  }
  s.wallU[i]=c?(c.u||0)+(c.omega||0)*(s.y[i]-c.y):0;
  s.wallV[i]=c?(c.v||0)-(c.omega||0)*(s.x[i]-c.x):0;
  s.wallW[i]=c?.w||0;
}

// 승인 구간에서 입자 중심과 벽의 상대 이동 상한으로 재표본화한다.
export function movingSweep(start,end,a,b,r,maxSteps=4096){
  const rel=a.map((v,k)=>v-[start.x,start.y,start.z][k]);
  const dest=b.map((v,k)=>v-[end.x,end.y,end.z][k]);
  const angle=rotation(start).angleTo(rotation(end));
  const travel=Math.hypot(...dest.map((v,k)=>v-rel[k]))+angle*Math.max(Math.hypot(...rel),Math.hypot(...dest));
  const n=Math.max(1,Math.ceil(travel/Math.min(.0005,r/2||.0005)));
  if(!Number.isFinite(n)||n>maxSteps)return {status:'unresolved'};
  let minimum=Infinity,previous;
  for(let j=0;j<=n;j++){
    const t=j/n,c=j===0?start:j===n?end:poseAt(start,end,t);
    const point=local(c,...a.map((v,k)=>v+(b[k]-v)*t));
    const clearance=distance(c,...point)-r;
    minimum=Math.min(minimum,clearance);
    if(clearance< -1e-6){
      if(c.shape&&contact(c,...point).distance>r+.0005)return {status:'unresolved',minimum,t};
      return {status:'penetration',minimum,t};
    }
    if(c.shape&&previous&&clearance+r<=travel/n&&crosses(c,previous,point))
      return {status:'penetration',minimum,t};
    previous=point;
  }
  return {status:minimum+1e-6>=travel/(2*n)?'clear':'unresolved',minimum};
}
export function sweepAudit(){
  const stats={target:0,checked:0,unresolved:0,penetrations:0};
  const check=(before,s)=>{
    stats.target+=s.n;
    for(let i=0;i<s.n;i++){
      const a=[s.oldX[i],s.oldY[i],s.oldZ[i]],b=[s.x[i],s.y[i],s.z[i]];
      let uncertain=false,penetration=false;
      for(const [k,c] of s.cups.entries()){
        const {status}=movingSweep(before[k],c,a,b,s.d/2);
        uncertain||=status==='unresolved';penetration||=status==='penetration';
      }
      if(uncertain&&!penetration)stats.unresolved++;
      else stats.checked++;
      if(penetration)stats.penetrations++;
    }
  };
  return Object.assign(check,{stats});
}
