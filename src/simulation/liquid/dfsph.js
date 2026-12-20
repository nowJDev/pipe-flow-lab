// DFSPH의 예측 밀도와 속도 발산을 각각 대칭 압력 증분으로 보정한다.
import {capillary} from './capillary.js';
import {pairs,density} from './neighbors.js';
import {save,finish} from './particles.js';
import {contactVelocity} from './pbf.js';

export function viscosity(s,p,dt,nu){
  const {dx,dy,dz,u,v,w,n}=s;
  dx.fill(0,0,n);dy.fill(0,0,n);dz.fill(0,0,n);
  for(let k=0;k<p.count;k++){
    const i=p.a[k],j=p.b[k],r=p.r[k];
    const f=2*nu*dt*.44762328*(1-.5*r)**2*r/((r*r+.01)*s.d*s.d);
    const a=f*(u[j]-u[i]),b=f*(v[j]-v[i]),c=f*(w[j]-w[i]);
    dx[i]+=a;dy[i]+=b;dz[i]+=c;
    dx[j]-=a;dy[j]-=b;dz[j]-=c;
  }
  for(let i=0;i<n;i++){u[i]+=dx[i];v[i]+=dy[i];w[i]+=dz[i];}
}

export function correct(s,p,dt,volume){
  const {n,u,v,w,d,rho,diag,lambda,dx,dy,dz}=s;
  const rate=s.rateTmp??=new Float32Array(s.capacity);
  const target=volume?.001:.0001,limit=s.limit??50;
  for(let count=0;count<=limit;count++){
    for(let i=0;i<n;i++){
      rate[i]=-2*s.solid[i]*((u[i]-s.wallU[i])*s.nx[i]+(v[i]-s.wallV[i])*s.ny[i]+(w[i]-s.wallW[i])*s.nz[i]);
    }
    for(let k=0;k<p.count;k++){
      const i=p.a[k],j=p.b[k];
      const a=(u[i]-u[j])*p.gx[k]+(v[i]-v[j])*p.gy[k]+(w[i]-w[j])*p.gz[k];
      rate[i]+=a;rate[j]+=a;
    }
    let sum=0,size=0,max=0;
    for(let i=0;i<n;i++){
      const err=!volume&&s.sigma>0&&rho[i]<.9?0:Math.max(0,rate[i]*dt/d+(volume?rho[i]-1:0));
      if(rho[i]>=.9&&diag[i]>1e-7){sum+=err;size++;}
      max=Math.max(max,err);
      lambda[i]=diag[i]<1e-7?0:-.36*err*d/(dt*diag[i]);
      const a=-2*lambda[i]*s.solid[i];
      dx[i]=a*s.nx[i];dy[i]=a*s.ny[i];dz[i]=a*s.nz[i];
    }
    const mean=size?sum/size:null;
    const ok=size>0&&mean<=target;
    if(count===limit||count>=2&&(ok||!size&&max<=target)){
      return {count,mean,max,excluded:n-size,ok:size?ok:null};
    }
    for(let k=0;k<p.count;k++){
      const i=p.a[k],j=p.b[k],f=lambda[i]+lambda[j];
      const a=f*p.gx[k],b=f*p.gy[k],c=f*p.gz[k];
      dx[i]+=a;dy[i]+=b;dz[i]+=c;
      dx[j]-=a;dy[j]-=b;dz[j]-=c;
    }
    // Δv = −dt·p/(ρ₀ d)·∇*W. 실제 속도에 적용한 두 보정만 누적한다.
    if(s.recordPressure)for(let i=0;i<n;i++)s.pressure.values[i]-=lambda[i]*s.material.density*d/dt;
    for(let i=0;i<n;i++){u[i]+=dx[i];v[i]+=dy[i];w[i]+=dz[i];}
    contactVelocity(s);
  }
}
export function stepDF(s,dt,project){
  if(s.recordPressure){
    const values=s.pressure?.values??new Float64Array(s.capacity);
    values.fill(0,0,s.n);
    s.pressure={unit:'Pa',step:s.step+1,dt,values};
  }
  save(s);
  project(s);
  let list=pairs(s);density(s,list);
  if(s.sigma>0)(s.interfaceForce??capillary)(s,list,dt);
  viscosity(s,list,dt,s.material?s.material.mu/s.material.density:1e-6);
  for(let i=0;i<s.n;i++)s.v[i]-=s.g*dt;
  const volume=correct(s,list,dt,true);
  for(let i=0;i<s.n;i++){
    s.x[i]+=dt*s.u[i];s.y[i]+=dt*s.v[i];s.z[i]+=dt*s.w[i];
  }
  project(s,true);contactVelocity(s);
  list=pairs(s);density(s,list);
  if(s.sigma>0){
    // 계면 힘의 고주파 잡음을 줄이는 수치 확산이다. 입력 점도와 별도로 적용한다.
    viscosity(s,list,dt,.11*s.d*s.d/dt);
    contactVelocity(s);
  }
  const divergence=correct(s,list,dt,false);
  s.df={volume,divergence,failed:volume.ok===false||divergence.ok===false};
  finish(s,dt);
}
