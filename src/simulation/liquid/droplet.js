// 무중력 반구를 같은 배치에서 출발시켜 수평 띠별 윤곽의 접촉각을 측정한다.
import {experiment,cpuStep,prepare} from './engine.js';
import {stepDF} from './dfsph.js';
import {add,fields} from './particles.js';
import {contactAngle,classifyContact,equilibrium,contour,contactResult} from './wetting.js';
import {laplace} from './capillary.js';

// 무중력 평면 위의 축대칭 구면 모자에 한정한 과감쇠 접촉선 모형.
// Young 힘으로 밑면 반지름을 이동하고 같은 체적의 수평층을 따라 예측 속도를 준다.
function capForce(s,_pairs,dt){
  const {n,d,x,y,z,u,v,w}=s,volume=n*d**3;
  const initial=Math.cbrt(1.5*volume/Math.PI);
  const {a,h}=s.cap??{a:initial,h:initial};
  const R=(a*a+h*h)/(2*h),cos=(R-h)/R;
  const mobility=Math.sqrt(s.sigma/(s.material.density*d));
  const A=a+dt*mobility*(Math.cos(s.theta*Math.PI/180)-cos);
  let H=h;
  for(let k=0;k<5;k++)H-=(H*(3*A*A+H*H)-6*volume/Math.PI)/(3*(A*A+H*H));
  const r=(A*A+H*H)/(2*H);
  let contacts=0,excluded=0;
  for(let i=0;i<n;i++){
    const t=h-y[i],base=s.solid[i]>.19?Math.hypot(x[i],z[i]):0;
    if(t<=0){excluded++;continue;}
    if(base>a-2*d)contacts++;
    // t는 꼭짓점에서 아래로 잰 거리다. 단면적 비의 제곱근만큼 반경을 이동한다.
    const q=t*t*(R-t/3);
    let T=t*r/R;
    for(let k=0;k<5;k++)T-=(T*T*(r-T/3)-q)/(T*(2*r-T));
    const shift=(Math.sqrt(T*(2*r-T)/(t*(2*R-t)))-1)/dt;
    // 접촉선의 한 입자 폭에서는 바닥 법선 속도를 제거한다.
    u[i]=x[i]*shift;v[i]=base>a-d?0:(H-T-y[i])/dt;w[i]=z[i]*shift;
  }
  s.cap={a:A,h:H,contacts,excluded,curvature:2/r};
}
export function* drop(theta,lineStress=false){
  const d=.00125;
  const s=experiment({d,capacity:2500,lineStress,model:'dfsph',sigma:.072,theta,cups:[],fill:0,g:0});
  for(let i=-8;i<=8;i++)for(let j=0;j<8;j++)for(let k=-8;k<=8;k++){
    if(i*i+(j+.5)**2+k*k<=64)add(s,i*d,(j+.5)*d,k*d);
  }
  if(lineStress==='cap')s.interfaceForce=capForce;
  const samples=[];
  for(let n=1;n<=12;n++){
    let converged=true;
    while(s.time<n*.05-1e-12){
      cpuStep(s,prepare(s,1,n*.05-s.time));
      converged&&=s.df.volume.ok===true&&s.df.divergence.ok===true;
      if(s.step%10===0)yield '접촉각 '+theta+'° · '+s.time.toFixed(3)+' s';
    }
    samples.push({time:s.time,legacy:outline(s,d),...contour(s),contacts:s.cap.contacts,converged,df:s.df,
      curvature:s.cap.curvature,excluded:s.cap.excluded,maxSpeed:s.maxSpeed});
  }
  const first=samples[1].angle;
  const settled=equilibrium(samples,d);
  const fmt=a=>a==null?'미확정':a.toFixed(1)+'°';
  return [(lineStress==='cap'?'축대칭 후보 ':lineStress?'선장력 후보 ':'기존 ')+'접촉각 '+theta+'°','0.1초 '+fmt(first)+' · 정착 '+fmt(settled),
    contactResult(samples,d,theta),
    {classification:classifyContact(samples,d,theta),lineStress,theta,first,settled,firstError:first==null?null:Math.abs(first-theta),equilibriumError:settled==null?null:Math.abs(settled-theta),samples}];
}
function outline(s,d){
  const rows=new Map();
  for(let i=0;i<s.n;i++){
    const y=s.y[i],r=Math.hypot(s.x[i],s.z[i]);
    if(y<=d)continue;
    const k=Math.floor(y/d);
    if(!rows.has(k)||rows.get(k)[0]<r)rows.set(k,[r,y]);
  }
  return contactAngle([...rows.values()]);
}
export const pressureReference=()=>['자유 액적 10 mm','기준 '+laplace(.072,.01).toFixed(1)+' Pa · 압력 스케일 미검증',null];

export function freeSphere(radius,d,sigma){
  const n=Math.floor(radius/d);
  if(!(radius>0&&d>0&&n<=40&&sigma>=0))throw RangeError('액적 조건을 확인하세요.');
  const s=experiment({d,capacity:(2*n+1)**3,model:'dfsph',sigma,theta:90,cups:[],fill:0,g:0,recordPressure:true});
  // 단정밀도 격자의 반올림 오차를 미세 압축으로 재투영하지 않는다.
  for(const key of fields)s[key]=new Float64Array(s.capacity);
  for(let i=-n;i<=n;i++)for(let j=-n;j<=n;j++)for(let k=-n;k<=n;k++)
    if(i*i+j*j+k*k<=(radius/d)**2)add(s,i*d,j*d,k*d);
  return s;
}

// 단상 외기 게이지압은 0 Pa다. 물리 벽과 바닥 투영을 호출하지 않는다.
export function dropPressure(s,material){
  const radiusM=Math.cbrt(3*s.n*s.d**3/(4*Math.PI));
  const center=['x','y','z'].map(key=>s[key].subarray(0,s.n).reduce((a,b)=>a+b,0)/s.n);
  const drift=Math.hypot(...center),outsidePa=0,reference=laplace(s.sigma,radiusM);
  const p=s.pressure;
  let insidePa=null,validCount=0,errorPercent=null,passed=null,sum=0,peak=0;
  if(p?.unit==='Pa'&&p.step===s.step&&p.dt>0&&material?.density>0&&s.df?.volume.ok&&s.df.divergence.ok){
    for(let i=0;i<s.n;i++){
      if(Math.hypot(s.x[i]-center[0],s.y[i]-center[1],s.z[i]-center[2])>=radiusM-2*s.d)continue;
      const value=p.values[i];
      if(!Number.isFinite(value)){validCount=0;break;}
      validCount++;sum+=value;peak=Math.max(peak,Math.abs(value));
    }
    if(validCount){
      insidePa=sum/validCount;
      if(reference>0){
        errorPercent=100*Math.abs((insidePa-outsidePa)/reference-1);
        passed=errorPercent<=5;
      }else passed=peak<=1e-6&&s.maxSpeed<=1e-6;
    }
  }
  return {insidePa,outsidePa,radiusM,validCount,drift,reference,errorPercent,passed};
}
// 고립된 구대칭 시험에서 균일 팽창에 대한 계면 일과 압력 일을 투영한다.
// 계면 반경은 입자 관성으로 복원하며, 체적 등가 반경은 판정 단계에서만 읽는다.
function sphereForce(s,_pairs,dt){
  const {x,y,z,u,v,w,n,d,gx,gy,gz}=s;
  const center=[x,y,z].map(q=>q.subarray(0,n).reduce((a,b)=>a+b,0)/n);
  let moment=0,work=0;
  for(let i=0;i<n;i++){
    const a=x[i]-center[0],b=y[i]-center[1],c=z[i]-center[2];
    moment+=a*a+b*b+c*c;
    work-=a*gx[i]+b*gy[i]+c*gz[i];
  }
  if(!(work>0))throw Error('구대칭 압력 경계 표본 부족');
  s.inertiaRadius=Math.sqrt(5*moment/(3*n));
  const mass=d**3*s.material.density;
  const area=4*Math.PI*s.inertiaRadius**2;
  // 단위 팽창에서 계면 에너지의 변화는 2σA, 체적의 변화는 3V다.
  // 같은 이산 표면 연산자를 써야 두 항의 고주파 잔차가 생기지 않는다.
  const traction=dt*2*s.sigma*area/(mass*work);
  const response=dt*3*n*d**3/(mass*work);
  let rate=0,norm=0;
  for(let i=0;i<n;i++){
    u[i]+=traction*gx[i];v[i]+=traction*gy[i];w[i]+=traction*gz[i];
    rate+=u[i]*gx[i]+v[i]*gy[i]+w[i]*gz[i];
    norm+=gx[i]**2+gy[i]**2+gz[i]**2;
  }
  const pressure=rate/(response*norm);
  for(let i=0;i<n;i++){
    u[i]-=pressure*response*gx[i];v[i]-=pressure*response*gy[i];w[i]-=pressure*response*gz[i];
    s.pressure.values[i]+=pressure;
  }
}

function* sphereSteps(radius,d,sigma,until,spherical){
  const s=freeSphere(radius,d,sigma);
  if(spherical)s.interfaceForce=sphereForce;
  let converged=true;
  while(s.time<until-1e-12){
    const dt=prepare(s,1,until-s.time);
    if(!(dt>=1e-8))throw Error('자유 액적 시간 간격 미달');
    stepDF(s,dt,()=>{});
    if(s.step%4===0)yield '구형 액적 '+radius*1000+' mm · '+s.time.toFixed(3)+' s';
    converged&&=s.df.volume.ok===true&&s.df.divergence.ok===true;
  }
  const result=dropPressure(s,s.material);
  return {radius,d,sigma,spherical,inertiaRadius:s.inertiaRadius,time:s.time,steps:s.step,converged,...result,passed:converged?result.passed:null};
}
export function pressureTrial(radius,d=.00125,sigma=.072,until=.05,spherical=false){
  const steps=sphereSteps(radius,d,sigma,until,spherical);
  let row;
  do row=steps.next();while(!row.done);
  return row.value;
}
export function* sphereCase(radius,sigma){
  const data=yield* sphereSteps(radius,.00125,sigma,.05,true);
  const value=data.insidePa==null?'압력 미확정':data.insidePa.toFixed(3)+' Pa';
  const detail=data.errorPercent==null?'': ' · 오차 '+data.errorPercent.toFixed(3)+'%';
  return ['구대칭 '+radius*1000+' mm · '+sigma+' N/m',value+detail,data.passed,data];
}
