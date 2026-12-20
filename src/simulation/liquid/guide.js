// 자동 따르기의 탈착식 받침 깔때기 치수와 내벽의 접촉 제약을 공유한다.
export function pourGuide(a,b,x,y,z){
  if(b.a||b.rx||b.ry||(!a.shape&&!b.shape))return;
  // 넓은 입구에는 직접 따른다. 여러 구멍이나 격실에서 동시에 나오는 물은 모아서 받는다.
  const spread=['maze','twin','honeycomb','wateringCan','duck','ring'].includes(a.type);
  if(!spread&&['glass','paper','beaker'].includes(b.type))return;
  const stem=Math.max(.014,b.H+b.y-y+.008);
  // 분사판과 본체 입구의 유출점이 최대 10 cm 떨어져 있어 양쪽 낙점을 함께 받는다.
  const top=a.type==='wateringCan'?.135:.092;
  return {x,y:y+.0005,z,top,neck:.007,height:stem+.059,stem};
}

export function guideContact(s,i,g,r){
  const y=s.y[i]-g.y;
  if(y<0||y>g.height)return;
  const x=s.x[i]-g.x,z=s.z[i]-g.z,d=Math.hypot(x,z);
  if(!d||d>g.top)return;
  const slope=(g.top-g.neck)/(g.height-g.stem);
  const limit=h=>g.neck+Math.max(0,h-g.stem)*slope;
  // 직전 위치가 깔때기 바깥이면 외부로 빗나간 입자다.
  const prevY=s.oldY[i]-g.y,px=s.oldX[i]-g.x,pz=s.oldZ[i]-g.z;
  if(prevY<0||Math.hypot(px,pz)>Math.min(g.top,limit(prevY))+1e-6)return;
  const k=y>g.stem?slope:0,inv=1/Math.hypot(1,k);
  const gap=(limit(y)-d)*inv;
  if(gap>=r)return;
  const nx=-x/d*inv,ny=k*inv,nz=-z/d*inv;
  s.x[i]+=nx*(r-gap);s.y[i]+=ny*(r-gap);s.z[i]+=nz*(r-gap);
  return [gap,nx,ny,nz];
}

// 벽 마찰로 접선 속도를 감쇠한다. 입구 밖의 낙하와 질량에는 개입하지 않는다.
export function guideFriction(s,dt){
  const g=s.action?.guide;
  if(!g)return;
  const loss=1-Math.exp(-dt/.012);
  for(let i=0;i<s.n;i++){
    const h=s.y[i]-g.y;
    if(h<0||h>g.height)continue;
    const x=s.x[i]-g.x,z=s.z[i]-g.z,d2=x*x+z*z;
    const limit=g.neck+(g.top-g.neck)*Math.max(0,h-g.stem)/(g.height-g.stem);
    if(!d2||d2>limit*limit||d2<(limit-1.4*s.d)**2)continue;
    const k=h>g.stem?(g.top-g.neck)/(g.height-g.stem):0;
    const d=Math.sqrt(d2);
    const normal=(k*s.v[i]-(s.u[i]*x+s.w[i]*z)/d)/(1+k*k);
    s.u[i]-=loss*(s.u[i]+normal*x/d);
    s.v[i]-=loss*(s.v[i]-normal*k);
    s.w[i]-=loss*(s.w[i]+normal*z/d);
  }
}
