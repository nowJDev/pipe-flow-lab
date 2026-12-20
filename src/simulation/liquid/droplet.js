// 무중력 반구를 같은 배치에서 출발시켜 수평 띠별 윤곽의 접촉각을 측정한다.
import {experiment,cpuStep,prepare} from './engine.js';
import {add} from './particles.js';
import {contactAngle,equilibrium,contour,contactResult} from './wetting.js';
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
    {lineStress,theta,first,settled,firstError:first==null?null:Math.abs(first-theta),equilibriumError:settled==null?null:Math.abs(settled-theta),samples}];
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
