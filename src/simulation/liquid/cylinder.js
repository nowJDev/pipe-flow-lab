// 천천히 기울이는 원통을 현 방향으로 적분한 얕은물 유한체적법으로 검증한다.
import {vessel} from './vessels.js';
import {settled,spillAngle} from './validation.js';

// 원의 각 띠 면적과 무게중심을 구한다. +x 쪽이 기울일 때 낮아지는 입술이다.
function strips(R,n){
  const area=new Float64Array(n),x=new Float64Array(n),width=new Float64Array(n+1);
  const half=t=>Math.sqrt(Math.max(0,R*R-t*t));
  const primitive=t=>t*half(t)+R*R*Math.asin(t/R);
  for(let i=0;i<n;i++){
    const l=R*(2*i/n-1),r=R*(2*(i+1)/n-1);
    area[i]=primitive(r)-primitive(l);
    x[i]=2*(half(l)**3-half(r)**3)/(3*area[i]);
    width[i]=2*half(l);
  }
  return {R,n,area,x,width};
}

// 경계 양쪽의 공통 바닥에 수심을 재구성한다. 정수압과 폭 변화 항을 같은 면에서 뺀다.
function advance(s,dt,slope,g){
  const {h,q,x,width,n,area,dh,dq}=s;
  dh.fill(0);dq.fill(0);
  for(let j=1;j<n;j++){
    const i=j-1;
    const left=h[i],right=Math.max(0,h[j]-slope*(x[j]-x[i]));
    const u=h[i]>1e-10?q[i]/h[i]:0,v=h[j]>1e-10?q[j]/h[j]:0;
    const c=Math.max(Math.abs(u)+Math.sqrt(g*left),Math.abs(v)+Math.sqrt(g*right));
    const a=u*left,b=v*right;
    const flow=.5*width[j]*(a+b-c*(right-left));
    const flux=.5*width[j]*(a*u+b*v+.5*g*(left*left+right*right)-c*(b-a));
    dh[i]-=flow;dh[j]+=flow;
    dq[i]-=flux-.5*g*width[j]*left*left;
    dq[j]+=flux-.5*g*width[j]*right*right;
  }
  for(let i=0;i<n;i++){
    h[i]+=dt*dh[i]/area[i];
    q[i]+=dt*dq[i]/area[i];
    if(!Number.isFinite(q[i]+h[i])||h[i]<0)throw Error('원통 유한체적 계산 발산');
    if(h[i]<1e-10)q[i]=0;
  }
}

// 가장 낮은 입술에서 실제 수심 기울기를 외삽해 넘친 단면만 적분한다.
// 외부로 나간 물은 즉시 제거하고 같은 비율로 운동량을 내보낸다.
function outflow({n,h,q,x,R,area},H){
  const j=n-1;
  const slope=Math.max(0,(h[j]-h[j-1])/(x[j]-x[j-1]));
  if(h[j]+slope*(R-x[j])<=H)return 0;
  let spill=0;
  for(let i=j;i>=0;i--){
    const edge=R*(2*(i+1)/n-1);
    if(h[i]+slope*(edge-x[i])<=H)break;
    const dx=2*R/(n*16);
    let volume=0;
    for(let k=0;k<16;k++){
      const t=edge-(k+.5)*dx;
      volume+=Math.max(0,h[i]+slope*(t-x[i])-H)*2*Math.sqrt(R*R-t*t)*dx;
    }
    const depth=Math.min(h[i],volume/area[i]);
    if(depth>0){
      q[i]*=1-depth/h[i];
      h[i]-=depth;
      spill+=depth*area[i];
    }
  }
  return spill;
}

export function* runCylinder(type,rate,d=.005){
  if(!['glass','tall'].includes(type)||![0,.5,1].includes(rate)||![.005,.004,.003,.0025,.002].includes(d))
    throw RangeError('원통 준정적 시험 조건 오류');
  const c=vessel(type),n=Math.ceil(2*c.R/d);
  const s=strips(c.R,n);
  for(const key of ['h','q','dh','dq'])s[key]=new Float64Array(n);
  const {x,h,q,area,width}=s,initial=150e-6;
  // 비대칭 초기 물기둥을 보존적으로 분배해 잔류 파동의 소멸도 검사한다.
  const weights=x.map((v,i)=>area[i]*(1+.05*v/c.R));
  const total=weights.reduce((a,b)=>a+b);
  for(let i=0;i<n;i++)h[i]=initial*weights[i]/(area[i]*total);
  let time=0,steps=0,speed=0,balance=0,spill=0,firstTime=null,stable=false,height=0;
  const samples=[],end=rate?1+70/rate:10;
  while(time<end-1e-10){
    let dt=Math.min(1/240,end-time);
    for(let i=0;i<n;i++){
      const signal=Math.sqrt(9.81*h[i])+(h[i]>1e-10?Math.abs(q[i])/h[i]:0);
      if(signal>0)dt=Math.min(dt,.65*area[i]/((width[i]+width[i+1])*signal));
    }
    if(!(dt>=1e-9)||steps>500000)throw Error('원통 유한체적 시간 간격 미달');
    const angle=Math.max(0,time+dt-1)*rate*Math.PI/180;
    advance(s,dt,Math.tan(angle),9.81*Math.cos(angle));
    time+=dt;steps++;
    spill+=outflow(s,c.H);
    if(firstTime===null&&spill>1e-12)firstTime=time;
    let remaining=0;
    speed=0;
    for(let i=0;i<n;i++){
      remaining+=h[i]*area[i];
      if(h[i]>1e-10)speed=Math.max(speed,Math.abs(q[i])/h[i]);
    }
    balance=Math.max(balance,Math.abs(initial-remaining-spill));
    if(!rate&&(steps%12===0||time>=end-1e-10)){
      height=(h[Math.floor((n-1)/2)]+h[Math.floor(n/2)])/2;
      stable=settled(samples,{time,height,speed,converged:true},d);
    }
    if(firstTime!==null&&time-firstTime>=.1)break;
    if(steps%1000===0)yield type+' 원통 유한체적 '+time.toFixed(2)+' s';
  }
  const actualMl=initial*1e6,balanceMl=balance*1e6,spillMl=spill*1e6;
  const data={method:'shallow-water',time,steps,rate,d,n,speed,actualMl,balanceMl,spillMl};
  if(rate){
    const expected=spillAngle(c,actualMl);
    const angle=firstTime==null?null:(firstTime-1)*rate;
    const pass=angle!=null&&time-firstTime>=.1&&Math.abs(angle-expected)<=5&&balanceMl<=1e-8;
    return [type+' 원통 첫 유출 '+rate+'°/s',angle==null?'유출 미관측':angle.toFixed(3)+'° / 이론 '+expected.toFixed(3)+'°',
      pass,{...data,firstTime,angle,expected}];
  }
  const expectedHeight=initial/(Math.PI*c.R**2);
  const errorPercent=100*Math.abs(height/expectedHeight-1);
  return [type+' 원통 유한체적 수위', (height*1000).toFixed(3)+' mm · 오차 '+errorPercent.toFixed(4)+'%',
    stable&&time>=10-1e-8&&spill===0&&balanceMl<=1e-8&&errorPercent<=2,
    {...data,settled:stable,height,errorPercent,expectedHeight}];
}
