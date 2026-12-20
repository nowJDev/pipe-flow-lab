// 자동 따르기의 탈착식 받침 깔때기 치수와 내벽의 접촉 제약을 공유한다.
export function pourGuide(a,b,x,y,z,ml=0,d=.005){
  if(b.a||b.rx||b.ry)return;
  const stem=Math.max(.014,b.H+b.y-y+.008);
  // 분사판과 본체 입구의 유출점이 최대 10 cm 떨어져 있어 양쪽 낙점을 함께 받는다.
  // 미세 간격에서 벽과 맞고 흩어지는 액적까지 받도록 상단과 낙차를 함께 늘린다.
  const fine=d<.003&&a.type!=='wateringCan';
  // 손잡이를 피하려고 더 높이 드는 경우, 수량이 늘면 확보한 공간을 집수부에 사용한다.
  // 위로 벌어지는 종이컵은 기본 집수부에서 분산이 더 작다.
  const handle=(a.type==='mug'&&b.shape&&b.type!=='maze')||!a.shape&&!b.shape&&(a.type==='mug'||b.type==='mug')&&
    a.type!=='paper'&&b.type!=='paper'&&ml>5;
  const top=(a.type==='wateringCan'||fine||handle) ? .145 : Math.min(.13,.105+ml*.0004);
  // 전구 목은 지름 20 mm다. 작은 배출관에 물이 밀려 쌓이지 않게 반경 1 mm 여유를 둔다.
  const neck=b.type==='ring' ? .011 : b.type==='bulb' ? .009 : b.shape ? .007 : Math.min(.021,b.profile.at(-1)[1]-.0005);
  const rise=(b.type==='bottle'||fine||handle) ? .091 : .059;
  return {x,y:y+.0005,z,top,neck,height:stem+rise,stem};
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
  const loss=1-Math.exp(-dt/.03);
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
