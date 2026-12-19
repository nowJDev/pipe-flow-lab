// 두 상의 색 함수 기울기에서 접선 응력 σ|∇c|(I−nnᵀ)을 만들어 대칭으로 전달한다.
export function stress(s,p){
  const {n,gx,gy,gz,diag,phase,rho,dx,dy,dz,ref}=s;
  for(let i=0;i<n;i++)gx[i]=gy[i]=gz[i]=diag[i]=0;
  for(let k=0;k<p.count;k++){
    const i=p.a[k],j=p.b[k],q=phase[j]-phase[i];
    if(!q)continue;
    const x=q*p.gx[k],y=q*p.gy[k],z=q*p.gz[k];
    gx[i]+=x/rho[j];gy[i]+=y/rho[j];gz[i]+=z/rho[j];
    gx[j]+=x/rho[i];gy[j]+=y/rho[i];gz[j]+=z/rho[i];
  }
  for(let i=0;i<n;i++){
    const m=Math.sqrt(gx[i]*gx[i]+gy[i]*gy[i]+gz[i]*gz[i]);
    if(m<1e-6)continue;
    diag[i]=s.tension*m/(s.d*s.d);gx[i]/=m;gy[i]/=m;gz[i]/=m;
  }
  for(let k=0;k<p.count;k++){
    const i=p.a[k],j=p.b[k],x=p.gx[k],y=p.gy[k],z=p.gz[k];
    const f=diag[i]+diag[j];if(!f)continue;
    const a=diag[i]*(gx[i]*x+gy[i]*y+gz[i]*z),b=diag[j]*(gx[j]*x+gy[j]*y+gz[j]*z);
    const X=f*x-a*gx[i]-b*gx[j],Y=f*y-a*gy[i]-b*gy[j],Z=f*z-a*gz[i]-b*gz[j];
    const L=1/(rho[i]*rho[j]*ref[phase[i]]),R=1/(rho[i]*rho[j]*ref[phase[j]]);
    dx[i]+=L*X;dy[i]+=L*Y;dz[i]+=L*Z;
    dx[j]-=R*X;dy[j]-=R*Y;dz[j]-=R*Z;
  }
}
