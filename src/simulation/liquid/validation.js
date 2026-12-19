// 원통의 정적 첫 유출각과 계산 입자에서 관측한 수면을 독립적으로 구한다.
export function theory(c,ml){
  const h=ml*1e-6/(Math.PI*c.R*c.R);
  if(!['glass','tall'].includes(c.type)||h<c.H/2-1e-9||h>c.H+1e-9)return null;
  return Math.atan((c.H-h)/c.R)*180/Math.PI;
}
export const valid=(active,received)=>active===received;
export function observation(s){
  const columns=new Map();
  let speed=0;
  for(let i=0;i<s.n;i++){
    if(s.inv.place[i]!==1)continue;
    const key=Math.round(s.x[i]/s.d)*1024+Math.round(s.z[i]/s.d);
    const y=s.y[i]-s.cups[0].y+s.d/2;
    columns.set(key,Math.max(columns.get(key)||0,y));
    speed+=Math.hypot(s.u[i],s.v[i],s.w[i]);
  }
  return {height:[...columns.values()].sort((a,b)=>a-b)[Math.floor(columns.size/2)],speed:speed/s.n};
}
