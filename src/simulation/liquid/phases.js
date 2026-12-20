// 폐쇄 수조에서 고정 질량 두 상의 밀도, 운동량과 기체 수송을 적분한다.
import {add,finish,save} from './particles.js';
import {pairs} from './neighbors.js';
import {couplePocketPressure,startTracking,loadPocketCase,trackFlux,readPockets,pocketSummary} from './pockets.js';
export {pocketCases,pocketSpacing} from './pockets.js';
import {project,contains,sweep} from './boundaries.js';
import {vessel} from './vessels.js';
import {stress} from './interfacial.js';
import {star} from './riemann.js';

export const isTank=model=>['oil','inverse','bubble','neck','pockets'].includes(model);
export function phaseStep(s){
  const nu=Math.max(.001/1000,(s.gas?.000018:.004)/s.ref[1]);
  return Math.min(.2*s.d/(s.sound+s.maxSpeed),.125*s.d*s.d/nu,
    s.tension>0?.2*Math.sqrt(Math.min(...s.ref)*s.d**3/s.tension):Infinity);
}

export function tank(s){
  const {model,d,capacity}=s;
  s.gas=model==='bubble'||model==='neck'||model==='pockets';
  const neck=model==='neck';
  const width=Math.round((neck?.08:.05)/d),height=Math.round((neck?.18:.08)/d);
  const R=width*d/2,H=height*d;
  s.box={R,H};
  s.cups=neck?[vessel('bottle',0,H-.009,0,Math.PI)]:[];
  if(neck&&s.wide){
    for(const row of s.cups[0].profile.slice(-2))row[1]=.02;
  }
  s.ref=[1000,s.gas?1000/(s.ratio||10):850];
  s.sound=Math.max(neck?24:16,Math.sqrt(10*s.g*H*1000/s.ref[1]));
  s.flux=[0,0];s.inner=new Uint8Array(capacity);
  s.mass0=[0,0];
  for(const k of ['p','dr','tx','ty','tz'])s[k]=new Float32Array(capacity);
  if(model==='pockets'){
    loadPocketCase(s);
    project(s);
    startTracking(s);
    readPockets(s,pairs(s));
    return;
  }
  for(let i=0;i<width;i++)for(let j=0;j<height;j++)for(let k=0;k<width;k++){
    const x=(i+.5)*d-R,y=(j+.5)*d,z=(k+.5)*d-R;
    const inside=neck&&contains(s.cups[0],x,y,z);
    if(neck&&sweep(s.cups[0],[x,y,z],[x,y,z],d*.48))continue;
    let light=model==='oil'?y>H/2:y<H/2+.004*Math.sin(120*x);
    if(model==='bubble')light=x*x+(y-H*.32)**2+z*z<(.013)**2;
    if(neck)light=!inside||y>H-.04;
    const phase=+light;
    const id=add(s,x,y,z,0,0,0,phase);
    if(id<0)throw Error('수조 입자 한도 초과');
    s.inner[id]=+inside;s.mass0[phase]++;
    const head=neck?Math.max(0,H-.04-y)*(light?0:1):model==='oil'?
      (Math.max(0,H/2-y)+Math.min(H/2,H-y)*.85):H-y;
    const pressure=1000*s.g*head;
    s.rho[id]=1+pressure/(s.sound*s.sound*s.ref[phase]);
  }
  s.initial=s.n;
  if(neck){
    project(s);
    startTracking(s);
    readPockets(s,pairs(s));
  }
}
export function stepTwo(s,dt){
  const {x,y,z,u,v,w,dx,dy,dz,dr,d,n,ref,phase,rho,p,tx,ty,tz,sound:c}=s;
  save(s);
  const pair=pairs(s),buf=[0,0];
  if(s.log&&s.step&&(s.couplePressure||s.step%8===0))readPockets(s,pair);
  for(let i=0;i<n;i++){
    dx[i]=dy[i]=dz[i]=dr[i]=tx[i]=ty[i]=tz[i]=0;
    p[i]=c*c*ref[phase[i]]*(rho[i]-1);
  }
  if(s.log&&s.couplePressure)couplePocketPressure(s,pair,dt);
  for(let k=0;k<pair.count;k++){
    const i=pair.a[k],j=pair.b[k],r=pair.r[k],f=1/(d*r);
    const a=(x[j]-x[i])*f,b=(y[j]-y[i])*f,h=(z[j]-z[i])*f;
    const l=phase[i],m=phase[j],L=ref[l],M=ref[m];
    const U=u[i]*a+v[i]*b+w[i]*h,V=u[j]*a+v[j]*b+w[j]*h;
    star(U,V,p[i],p[j],c*L*rho[i],c*M*rho[j],buf);
    const g=.89524656*(1-.5*r)**2/d;
    dr[i]+=rho[i]*g*(U-buf[0])/rho[j];dr[j]+=rho[j]*g*(buf[0]-V)/rho[i];
    const force=-g*buf[1]/(rho[i]*rho[j]);
    const visc=(l||m?s.gas?.000018:.004:.001)*g/(d*(r+.01));
    const A=force*a+visc*(u[j]-u[i]),B=force*b+visc*(v[j]-v[i]),C=force*h+visc*(w[j]-w[i]);
    dx[i]+=A/L;dy[i]+=B/L;dz[i]+=C/L;
    dx[j]-=A/M;dy[j]-=B/M;dz[j]-=C/M;
    if(s.gas&&l&&m){
      const shift=.001*c*c*dt*g;
      tx[i]-=shift*a;ty[i]-=shift*b;tz[i]-=shift*h;
      tx[j]+=shift*a;ty[j]+=shift*b;tz[j]+=shift*h;
    }
  }
  if(s.tension>0)stress(s,pair);
  // 기체 수송과 물리 속도의 차이를 보존형 운동량 플럭스로 반영한다.
  if(s.gas)for(let k=0;k<pair.count;k++){
    const i=pair.a[k],j=pair.b[k];
    if(!phase[i]||!phase[j])continue;
    const a=(tx[i]*pair.gx[k]+ty[i]*pair.gy[k]+tz[i]*pair.gz[k])/d;
    const b=(tx[j]*pair.gx[k]+ty[j]*pair.gy[k]+tz[j]*pair.gz[k])/d;
    const X=a*u[i]+b*u[j],Y=a*v[i]+b*v[j],Z=a*w[i]+b*w[j];
    dx[i]+=X;dy[i]+=Y;dz[i]+=Z;
    dx[j]-=X;dy[j]-=Y;dz[j]-=Z;
  }
  const {R,H}=s.box;
  for(let i=0;i<n;i++){
    const density=rho[i]+dt*dr[i];
    if(!(density>0&&Number.isFinite(density)))throw Error('양의 밀도 조건 위반 · 마지막 정상 표본 유지');
    if(!Number.isFinite(p[i]+dx[i]+dy[i]+dz[i]+tx[i]+ty[i]+tz[i]))throw Error('두 상의 압력·속도 오류');
  }
  for(let i=0;i<n;i++){
    rho[i]+=dt*dr[i];
    u[i]+=dt*dx[i];v[i]+=dt*(dy[i]-s.g);w[i]+=dt*dz[i];
    x[i]+=dt*(u[i]+tx[i]);y[i]+=dt*(v[i]+ty[i]);z[i]+=dt*(w[i]+tz[i]);
    if(x[i]<-R+d/2||x[i]>R-d/2){x[i]=Math.sign(x[i])*(R-d/2);u[i]=0;}
    if(z[i]<-R+d/2||z[i]>R-d/2){z[i]=Math.sign(z[i])*(R-d/2);w[i]=0;}
    if(y[i]<d/2||y[i]>H-d/2){y[i]=Math.max(d/2,Math.min(H-d/2,y[i]));v[i]=0;}
  }
  if(s.cups.length){
    project(s,true);
    for(let i=0;i<n;i++){
      if(s.solid[i]<.205-1e-5)continue;
      const speed=u[i]*s.nx[i]+v[i]*s.ny[i]+w[i]*s.nz[i];
      if(speed>=0)continue;
      u[i]-=speed*s.nx[i];v[i]-=speed*s.ny[i];w[i]-=speed*s.nz[i];
    }
    trackFlux(s,dt);
  }
  finish(s,dt);
}
export function summary(s){
  const counts=[0,0],centers=[0,0],volumes=[0,0],inside=[0,0],speeds=[0,0];
  for(let i=0;i<s.n;i++){
    const k=s.phase[i];
    counts[k]++;centers[k]+=s.y[i];volumes[k]+=s.unit/s.rho[i];speeds[k]+=s.v[i];
    inside[k]+=s.inner[i]*s.unit;
  }
  const mass=counts.map((v,i)=>v*s.unit*s.ref[i]/1000);
  const neckCells=s.model==='neck'?2*s.cups[0].profile.at(-1)[1]/s.d:0;
  return {pockets:s.log?pocketSummary(s):null,neckCells,tension:s.tension,sound:s.sound,mass,volumes,centers:centers.map((v,i)=>1000*v/counts[i]),inside,
    speeds:speeds.map((v,i)=>v/counts[i]),density:s.ref[1],box:s.box,flux:s.flux.map(n=>n*s.unit),
    error:Math.max(...counts.map((v,i)=>Math.abs(v/s.mass0[i]-1)*100))};
}
