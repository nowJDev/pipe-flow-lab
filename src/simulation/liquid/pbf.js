// 3차원 PBF의 예측, 밀도 제약과 벽 상대 속도를 계산한다.
import { save, finish } from './particles.js';
import { pairs, density } from './neighbors.js';

export function stepPBF(s,dt,project){
  const {n,d,x,y,z,u,v,w,rho,lambda,dx,dy,dz}=s;
  save(s);
  for(let i=0;i<n;i++){
    v[i]-=s.g*dt;
    x[i]+=dt*u[i]; y[i]+=dt*v[i]; z[i]+=dt*w[i];
  }
  project?.(s,true);
  let list;
  for(let pass=0;pass<=s.iterations;pass++){
    list=pairs(s);
    let parallel=false;
    if(s.pool&&pass<s.iterations&&n){
      try{parallel=s.pool.correct(s,list);}
      catch(e){s.pool.dispose();s.pool=null;s.reason='JS 복귀 · '+e.message;}
      if(s.pool&&!parallel){density(s,list);break;}
    }
    if(!parallel){
      density(s,list);
      if(pass===s.iterations)break;
      let max=0;
      for(let i=0;i<n;i++){
        const err=Math.max(0,rho[i]-1);
        max=Math.max(err,max);
        lambda[i]=-err/(s.diag[i]+.03);
        const a=-2*lambda[i]*s.solid[i];
        dx[i]=a*s.nx[i];dy[i]=a*s.ny[i];dz[i]=a*s.nz[i];
      }
      if(max<.0005)break;
      for(let k=0;k<list.count;k++){
        const i=list.a[k],j=list.b[k],l=lambda[i]+lambda[j];
        const a=l*list.gx[k],b=l*list.gy[k],c=l*list.gz[k];
        dx[i]+=a;dy[i]+=b;dz[i]+=c;
        dx[j]-=a;dy[j]-=b;dz[j]-=c;
      }
    }
    for(let i=0;i<n;i++){
      const f=d*Math.min(.72,.23/Math.sqrt(dx[i]**2+dy[i]**2+dz[i]**2+1e-12));
      x[i]+=dx[i]*f; y[i]+=dy[i]*f; z[i]+=dz[i]*f;
    }
    project?.(s,true);
  }
  for(let i=0;i<n;i++){
    u[i]=(x[i]-s.oldX[i])/dt;
    v[i]=(y[i]-s.oldY[i])/dt;
    w[i]=(z[i]-s.oldZ[i])/dt;
  }
  // XSPH는 같은 시간층의 속도차를 양쪽에 반대로 더한다.
  dx.fill(0,0,n);dy.fill(0,0,n);dz.fill(0,0,n);
  for(let k=0;k<list.count;k++){
    const i=list.a[k],j=list.b[k],f=(s.smooth??.075)*list.w[k];
    const a=f*(u[j]-u[i]),b=f*(v[j]-v[i]),c=f*(w[j]-w[i]);
    dx[i]+=a;dy[i]+=b;dz[i]+=c;
    dx[j]-=a;dy[j]-=b;dz[j]-=c;
  }
  for(let i=0;i<n;i++){
    u[i]+=dx[i];v[i]+=dy[i];w[i]+=dz[i];
  }
  contactVelocity(s);
  finish(s,dt);
}
export function contactVelocity(s){
  for(let i=0;i<s.n;i++)if(s.solid[i]>.19){
    const x=s.nx[i],y=s.ny[i],z=s.nz[i];
    const k=Math.min(0,(s.u[i]-s.wallU[i])*x+(s.v[i]-s.wallV[i])*y+(s.w[i]-s.wallW[i])*z);
    s.u[i]-=k*x;s.v[i]-=k*y;s.w[i]-=k*z;
  }
}
