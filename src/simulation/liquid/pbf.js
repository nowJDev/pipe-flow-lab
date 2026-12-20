// 3차원 PBF의 예측, 밀도 제약과 벽 상대 속도를 계산한다.
import {guideFriction} from './guide.js';
import { save, finish, timedPBF } from './particles.js';
import { pairs, density } from './neighbors.js';

export function correctionDecision(pass,compression,displacement,busy,previous=0){
  if(!Number.isFinite(compression+displacement))throw Error('비유한 입자 보정');
  if(pass>=(busy?2:1)&&compression<.0005&&displacement<=.01)return 'accept';
  if(pass<4)return 'continue';
  if(compression<=.02&&displacement<=.05)return 'accept';
  if(pass<6||![6,8,12,16].includes(pass))return 'continue';
  return pass<16&&Math.max(compression/.02,displacement/.05)<previous?'continue':'retry';
}
function assess(s,pass,shift){
  let max=0,sum=0;
  for(let i=0;i<s.n;i++){
    const e=Math.max(0,s.rho[i]-1);
    sum+=e;max=Math.max(max,e);
  }
  const busy=s.pour||s.cups.some(c=>c.u||c.v||c.w||c.spin?.some(a=>a));
  const decision=s.n?correctionDecision(pass,max,shift,busy,s.correctionScore):'accept';
  if([4,6,8,12].includes(pass))s.correctionScore=Math.max(max/.02,shift/.05);
  s.correction={iterations:pass,max:s.n?max:null,mean:s.n?sum/s.n:null,shift};
  // 회전 중 벽 접촉이 바뀌면 잔차가 일시적으로 증가한다. 같은 한도 내에서 다시 평가한다.
  if(decision==='retry'&&s.action&&pass<16)return false;
  if(decision==='retry')throw Object.assign(Error('PBF 미수렴 · 최대 압축 '+max+' · 보정 '+shift),{retryPBF:true});
  return decision==='accept';
}

export function stepPBF(s,dt,project,layer){
  const {n,d,x,y,z,u,v,w,rho,lambda,dx,dy,dz}=s;
  save(s);
  for(let i=0;i<n;i++){
    if(layer?.frozen(i))continue;
    v[i]-=s.g*dt;
    x[i]+=dt*u[i]; y[i]+=dt*v[i]; z[i]+=dt*w[i];
  }
  project?.(s,true);
  const adaptive=timedPBF(s)&&s.adaptive!==false;
  const history=adaptive?(s.correctionPositions??=new Float32Array(s.capacity*3)):null;
  let list,shift=0;
  for(let pass=0;pass<=(adaptive?16:s.iterations);pass++){
    list=pairs(s);
    let parallel=false;
    if(!s.volumeMap&&!adaptive&&s.pool&&pass<s.iterations&&n){
      try{parallel=s.pool.correct(s,list);}
      catch(e){s.pool.dispose();s.pool=null;s.reason='JS 복귀 · '+e.message;}
      if(s.pool&&!parallel){density(s,list);break;}
    }
    if(!parallel){
      density(s,list);
      if(pass===0&&s.recordCompression){
        s.preCompression=0;
        for(let i=0;i<n;i++)s.preCompression=Math.max(s.preCompression,rho[i]-1);
      }
      if(adaptive?assess(s,pass,shift):pass===s.iterations)break;
      let max=0;
      for(let i=0;i<n;i++){
        const err=Math.max(0,rho[i]-1);
        max=Math.max(err,max);
        lambda[i]=-err/(s.diag[i]+.03);
        if(s.volumeMap){
          const f=s.volumeField;
          dx[i]=lambda[i]*f.x[i];dy[i]=lambda[i]*f.y[i];dz[i]=lambda[i]*f.z[i];
          continue;
        }
        const a=-2*lambda[i]*s.solid[i];
        dx[i]=a*s.nx[i];dy[i]=a*s.ny[i];dz[i]=a*s.nz[i];
      }
      if(!adaptive&&max<.0005)break;
      for(let k=0;k<list.count;k++){
        const i=list.a[k],j=list.b[k],l=lambda[i]+lambda[j];
        if(layer&&!layer.interact(i,j,pass))continue;
        const a=l*list.gx[k],b=l*list.gy[k],c=l*list.gz[k];
        dx[i]+=a;dy[i]+=b;dz[i]+=c;
        dx[j]-=a;dy[j]-=b;dz[j]-=c;
      }
    }
    for(let i=0;i<n;i++){
      if(history){history[3*i]=x[i];history[3*i+1]=y[i];history[3*i+2]=z[i];}
      const f=d*Math.min(.72,.23/Math.sqrt(dx[i]**2+dy[i]**2+dz[i]**2+1e-12));
      if(layer){
        if(layer.frozen(i))continue;
        if(f<.72*d)throw Error('보정 제한에 따른 반대 충격량 손실');
        if(layer.defer(i,dx[i]*f/dt,dy[i]*f/dt,dz[i]*f/dt))continue;
      }
      x[i]+=dx[i]*f; y[i]+=dy[i]*f; z[i]+=dz[i]*f;
    }
    project?.(s,true);
    if(history){
      let max2=0;
      for(let i=0;i<n;i++){
        const a=x[i]-history[3*i],b=y[i]-history[3*i+1],c=z[i]-history[3*i+2];
        max2=Math.max(max2,a*a+b*b+c*c);
      }
      shift=Math.sqrt(max2)/d;
    }
  }
  for(let i=0;i<n;i++){
    if(layer?.frozen(i))continue;
    u[i]=(x[i]-s.oldX[i])/dt;
    v[i]=(y[i]-s.oldY[i])/dt;
    w[i]=(z[i]-s.oldZ[i])/dt;
  }
  // XSPH는 같은 시간층의 속도차를 양쪽에 반대로 더한다.
  dx.fill(0,0,n);dy.fill(0,0,n);dz.fill(0,0,n);
  for(let k=0;k<list.count;k++){
    const i=list.a[k],j=list.b[k],f=(s.smooth??.075)*list.w[k];
    if(layer&&!layer.interact(i,j,-1))continue;
    const a=f*(u[j]-u[i]),b=f*(v[j]-v[i]),c=f*(w[j]-w[i]);
    dx[i]+=a;dy[i]+=b;dz[i]+=c;
    dx[j]-=a;dy[j]-=b;dz[j]-=c;
  }
  for(let i=0;i<n;i++){
    if(layer&&(layer.frozen(i)||layer.defer(i,dx[i],dy[i],dz[i])))continue;
    u[i]+=dx[i];v[i]+=dy[i];w[i]+=dz[i];
  }
  contactVelocity(s,layer);
  guideFriction(s,dt);
  finish(s,dt);
}
export function contactVelocity(s,layer){
  for(let i=0;i<s.n;i++)if(s.solid[i]>.19&&!layer?.frozen(i)){
    const x=s.nx[i],y=s.ny[i],z=s.nz[i];
    const k=Math.min(0,(s.u[i]-s.wallU[i])*x+(s.v[i]-s.wallV[i])*y+(s.w[i]-s.wallW[i])*z);
    s.u[i]-=k*x;s.v[i]-=k*y;s.w[i]-=k*z;
  }
}
