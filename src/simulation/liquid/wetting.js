// 벽 접선 성분과 액체 쪽 접촉각에서 목표 계면 법선을 구한다.
export function wetNormal(n,wall,theta){
  const dot=n.reduce((v,x,i)=>v+x*wall[i],0);
  const t=n.map((x,i)=>x-dot*wall[i]);
  const length=Math.hypot(...t);
  if(length<1e-6)return null;
  const a=theta*Math.PI/180;
  return wall.map((x,i)=>Math.cos(a)*x+Math.sin(a)*t[i]/length);
}

// 축대칭 액적의 r²+y² = 2 y₀ y + R²−y₀²를 최소제곱으로 맞춘다.
export function contactAngle(points){
  const n=points.length;
  let sum=0,sy=0,sy2=0,syz=0;
  for(const [r,y] of points){
    const z=r*r+y*y;
    sum+=z;sy+=y;sy2+=y*y;syz+=y*z;
  }
  const center=(n*syz-sy*sum)/(2*(n*sy2-sy*sy));
  const r=Math.sqrt((sum-2*center*sy)/n+center*center);
  return n>=4&&Math.abs(center)<r?Math.acos(-center/r)*180/Math.PI:null;
}

// 50 ms마다 읽은 최근 5회가 2° 이내에서 정착해야 한다.
export function stableContact(values){
  const window=values.slice(-5);
  if(window.length<5||!window.every(Number.isFinite)||Math.max(...window)-Math.min(...window)>2)return null;
  return window.sort((a,b)=>a-b)[2];
}
