// 계면 법선을 평활화하고 곡률과 농도 기울기로 표면장력을 적분한다.
import {wetNormal} from './wetting.js';
export const laplace=(sigma,r)=>2*sigma/r;
export function capillary(s,p,dt){
  const {n,d,theta,sigma}=s;
  const [x,y,z,X,Y,Z,g,K]=s.interface??=Array.from({length:8},()=>new Float32Array(s.capacity));
  for(let i=0;i<n;i++){
    const a=s.gx[i],b=s.gy[i],c=s.gz[i],m=Math.sqrt(a*a+b*b+c*c);
    const f=m>.15?-1/m:0;
    g[i]=f&&s.rho[i]<.99?m:0;
    X[i]=x[i]=a*f;Y[i]=y[i]=b*f;Z[i]=z[i]=c*f;
    K[i]=0;
  }
  for(let k=0;k<p.count;k++){
    const i=p.a[k],j=p.b[k],w=p.w[k];
    if(!g[i]||!g[j])continue;
    X[i]+=w*x[j];Y[i]+=w*y[j];Z[i]+=w*z[j];
    X[j]+=w*x[i];Y[j]+=w*y[i];Z[j]+=w*z[i];
  }
  let contacts=0,unknown=0,max=0;
  for(let i=0;i<n;i++)if(g[i]){
    const w=Math.min(1,s.solid[i]/.205);
    if(w){
      const t=wetNormal([X[i],Y[i],Z[i]],[s.nx[i],s.ny[i],s.nz[i]],theta);
      if(t){
        contacts++;
        X[i]+=(t[0]-X[i])*w;Y[i]+=(t[1]-Y[i])*w;Z[i]+=(t[2]-Z[i])*w;
      }else unknown++;
    }
    const m=1/Math.max(1e-8,Math.hypot(X[i],Y[i],Z[i]));
    X[i]*=m;Y[i]*=m;Z[i]*=m;
  }
  for(let k=0;k<p.count;k++){
    const i=p.a[k],j=p.b[k];if(!g[i]||!g[j])continue;
    const q=((X[j]-X[i])*p.gx[k]+(Y[j]-Y[i])*p.gy[k]+(Z[j]-Z[i])*p.gz[k])/d;
    K[i]+=q;K[j]+=q;
  }
  // 곡률을 같은 방향의 이웃과 평균해 한 입자의 잡음이 힘으로 증폭되는 것을 줄인다.
  const filtered=s.filtered??=new Float32Array(s.capacity);
  const weight=s.support??=new Float32Array(s.capacity);
  for(let i=0;i<n;i++){filtered[i]=.1*K[i];weight[i]=.1;}
  for(let k=0;k<p.count;k++){
    const i=p.a[k],j=p.b[k];if(!g[i]||!g[j])continue;
    const w=p.w[k]*Math.max(0,X[i]*X[j]+Y[i]*Y[j]+Z[i]*Z[j]);
    filtered[i]+=w*K[j];filtered[j]+=w*K[i];weight[i]+=w;weight[j]+=w;
  }
  for(let i=0;i<n;i++)K[i]=filtered[i]/weight[i];
  for(let i=0;i<n;i++){
    const a=-sigma*K[i]*g[i]/((s.material?.density??1000)*d);
    max=Math.max(max,Math.abs(a));
    s.u[i]+=dt*a*X[i];s.v[i]+=dt*a*Y[i];s.w[i]+=dt*a*Z[i];
  }
  s.cap={contacts,unknown,max,theta,sigma};
}
