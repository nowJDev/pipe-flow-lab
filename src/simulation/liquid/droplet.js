// 무중력 반구를 같은 배치에서 출발시켜 수평 띠별 윤곽의 접촉각을 측정한다.
import {experiment,cpuStep,prepare} from './engine.js';
import {stepDF} from './dfsph.js';
import {add} from './particles.js';
import {contactAngle,classifyContact,equilibrium,contour,contactResult} from './wetting.js';
import {laplace} from './capillary.js';

export function* drop(theta,lineStress=false){
  const d=.00125;
  const s=experiment({d,capacity:2500,lineStress,model:'dfsph',sigma:.072,theta,cups:[],fill:0,g:0});
  for(let i=-8;i<=8;i++)for(let j=0;j<8;j++)for(let k=-8;k<=8;k++){
    if(i*i+(j+.5)**2+k*k<=64)add(s,i*d,(j+.5)*d,k*d);
  }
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
  return [(lineStress?'선장력 후보 ':'기존 ')+'접촉각 '+theta+'°','0.1초 '+fmt(first)+' · 정착 '+fmt(settled),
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
export function pressureTrial(radius,d=.00125,sigma=.072,until=.05){
  const s=freeSphere(radius,d,sigma);
  let converged=true;
  while(s.time<until-1e-12){
    const dt=prepare(s,1,until-s.time);
    if(!(dt>=1e-8))throw Error('자유 액적 시간 간격 미달');
    stepDF(s,dt,()=>{});
    converged&&=s.df.volume.ok===true&&s.df.divergence.ok===true;
  }
  const result=dropPressure(s,s.material);
  return {radius,d,sigma,time:s.time,steps:s.step,converged,...result,passed:converged?result.passed:null};
}
