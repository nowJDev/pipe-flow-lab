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

// 입술의 세계 높이를 통과하는 수평면 아래 단면적을 적분한다. x = R sin(t).
export function retainAt(c,angle){
  if(!['glass','tall'].includes(c.type)||!(angle>=0&&angle<=90))return null;
  if(angle===90)return 0;
  const slope=Math.tan(angle*Math.PI/180);
  // 원형 입술의 세계 좌표 최고점을 넘는 평면과 원통 내부의 교집합.
  const crest=c.rimRadius?Math.max(0,c.rimRadius/Math.cos(angle*Math.PI/180)-.001*slope):0;
  const end=Math.asin(Math.max(-1,1-(c.H+crest)/(c.R*slope)));
  const N=256,dt=(Math.PI/2-end)/N;
  let sum=0;
  for(let i=0;i<=N;i++){
    const t=end+i*dt;
    const h=Math.min(c.H,Math.max(0,c.H+crest-c.R*(1-Math.sin(t))*slope));
    sum+=(i===0||i===N?1:i%2?4:2)*h*Math.cos(t)**2;
  }
  return 2e6*c.R*c.R*sum*dt/3;
}
export function spillAngle(c,ml){
  if(!(ml>0&&ml<=retainAt(c,0)+1e-8))return null;
  let lo=0,hi=90;
  for(let i=0;i<40;i++){
    const a=(lo+hi)*.5;
    if(retainAt(c,a)>ml)lo=a;else hi=a;
  }
  return (lo+hi)*.5;
}

// 입자가 경계면을 다시 통과하면 이전의 외향 기록은 무효다.
export function keepCrossing(pending,id,t0,t1,a0,a1,h0,h1){
  if(h1<=0){pending.delete(id);return null;}
  if(h0<=0&&h1>0){
    const f=-h0/(h1-h0);
    pending.set(id,{id,time:t0+f*(t1-t0),angle:a0+f*(a1-a0)});
  }
  const crossing=pending.get(id);
  return crossing&&t1-crossing.time>=.1?crossing:null;
}

export function settled(window,sample,d){
  const {time,height,speed,converged}=sample;
  if(!converged||!Number.isFinite(height+speed)||speed>.01){window.length=0;return false;}
  window.push(sample);
  while(window.length>1&&window[1].time<=time-.25)window.shift();
  if(time-window[0].time<.25-1e-10)return false;
  const heights=window.map(p=>p.height);
  return Math.max(...heights)-Math.min(...heights)<=.1*d;
}

export function wallStats(s){
  const c=s.cups[0],bins=Array.from({length:3},()=>({count:0,bias:0}));
  let kinetic=0;
  const heights=new Map();
  for(let i=0;i<s.n;i++){
    kinetic+=.5*s.material.density*s.d**3*(s.u[i]**2+s.v[i]**2+s.w[i]**2);
    if(s.inv.place[i]!==1)continue;
    const r=Math.hypot(s.x[i]-c.x,s.z[i]-c.z);
    const bin=bins[Math.max(0,Math.min(2,Math.floor((c.R-r)/s.d)))];
    bin.count++;bin.bias+=s.rho[i]-1;
    if(r>c.R/2)continue;
    const key=Math.round(s.x[i]/s.d)*1024+Math.round(s.z[i]/s.d);
    heights.set(key,Math.max(heights.get(key)||0,s.y[i]-c.y+s.d/2));
  }
  return {kinetic,bias:bins.map(b=>b.count?b.bias/b.count:null),
    center:[...heights.values()].sort((a,b)=>a-b)[Math.floor(heights.size/2)]??null};
}

// 수위는 중심 열 중앙값에 표면 반간격을 더한 값이다. 압축은 마지막 구간 밖에서도 보존한다.
export function restReport(samples,c,actualMl,baselineBias){
  const expectedHeight=actualMl*1e-6/(Math.PI*c.R*c.R),last=samples.at(-1);
  const window=[];
  let stable=false,maxCompression=0,maxBefore=0,conserved=true,complete=last?.time>=10-1e-8;
  for(const [i,row] of samples.entries()){
    complete&&=row.step===i+1&&row.time>(samples[i-1]?.time??0)&&row.d===last.d&&Number.isFinite(row.compression);
    conserved&&=row.balance===0&&row.leaks===0;
    maxCompression=Math.max(maxCompression,row.compression);
    maxBefore=Math.max(maxBefore,row.before??0);
    stable=settled(window,{time:row.time,height:row.center,speed:row.speed,converged:row.converged&&row.center!=null},row.d);
  }
  const height=stable?window.reduce((a,p)=>a+p.height,0)/window.length:null;
  const errorPercent=height===null||!(expectedHeight>0)?null:100*Math.abs(height/expectedHeight-1);
  const bias=last?.bias??[];
  const improved=[baselineBias,bias[0]].every(Number.isFinite)?Math.abs(bias[0])<Math.abs(baselineBias):null;
  const pass=limit=>!complete?null:stable&&conserved&&errorPercent!==null&&errorPercent<=limit&&maxCompression<=limit/100?improved:false;
  return {complete,settled:stable,conserved,maxCompression,maxBefore,actualMl,expectedHeight,height,
    particleCenter:height===null?null:height-last.d/2,surfaceOffset:last?.d/2,errorPercent,
    kinetic:last?.kinetic,bias,improved,passed:pass(2),longTerm:pass(1)};
}

// 동일 입자의 다른 출구를 통한 재진입도 원래 용기 기준으로 취소한다.
export function firstOverflow(events,poses,startTime){
  const end=poses.at(-1)?.time;
  const list=events.filter(e=>e.external&&e.time>=startTime&&e.time<=end).sort((a,b)=>a.time-b.time);
  for(const event of list){
    const {id,time,key,signedMl}=event;
    if(!(signedMl>0)||end-time<.1-1e-10)continue;
    const back=list.find(e=>e.id===id&&e.signedMl<0&&e.time>=time&&e.key.split('.')[0]===key.split('.')[0]);
    if(back&&back.time-time<.1-1e-10)continue;
    const i=poses.findIndex(p=>p.time>=time);
    if(i<0||!i&&poses[0].time!==time)continue;
    const before=poses[i-1]??poses[i],after=poses[i];
    const angle=i?before.a+(after.a-before.a)*(time-before.time)/(after.time-before.time):after.a;
    if(Number.isFinite(angle))return {id,time,key,angle,reentered:!!back};
  }
  return null;
}
