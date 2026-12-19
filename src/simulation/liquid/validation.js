// 원통의 정적 첫 유출각과 계산 입자에서 관측한 수면을 독립적으로 구한다.
export function theory(c,ml){
  const h=ml*1e-6/(Math.PI*c.R*c.R);
  if(!['glass','tall'].includes(c.type)||h<c.H/2-1e-9||h>c.H+1e-9)return null;
  return Math.atan((c.H-h)/c.R)*180/Math.PI;
}
export const valid=(active,received)=>active===received;
const p95=a=>a.length?a.sort((x,y)=>x-y)[Math.ceil(.95*a.length)-1]:null;
export function displayStats(frames,start,duration=6000,approvals=[]){
  const stamps=new Map(approvals.map(row=>[row.step,row.approvedAtMs]));
  const gaps=[],lags=[],end=start+duration;
  let last=start,step=-1;
  for(const frame of frames){
    const at=frame.completedAtMs;
    if(!Number.isFinite(at)||at<last||at>end||!Number.isInteger(frame.step)||frame.step<=step)continue;
    step=frame.step;
    gaps.push(at-last);last=at;
    if(stamps.has(step))lags.push(at-stamps.get(step));
  }
  const fps=gaps.length*1000/duration;
  gaps.push(end-last);
  const gap=p95(gaps);
  return {fps,p95:gap,latencyP95:p95(lags),basic:fps>=30&&gap<=1000/30,high:fps>=60&&gap<=1000/60};
}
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
