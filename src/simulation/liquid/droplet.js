// 무중력 반구를 같은 배치에서 출발시켜 수평 띠별 윤곽의 접촉각을 측정한다.
import {experiment,cpuStep,prepare} from './engine.js';
import {add} from './particles.js';
import {contactAngle} from './wetting.js';
import {laplace} from './capillary.js';

export function* drop(theta){
  const d=.00125,R=.01;
  const s=experiment({d,capacity:2500,model:'dfsph',sigma:.072,theta,cups:[],fill:0,g:0});
  for(let i=-8;i<=8;i++)for(let j=0;j<8;j++)for(let k=-8;k<=8;k++){
    if(i*i+(j+.5)**2+k*k<=64)add(s,i*d,(j+.5)*d,k*d);
  }
  while(s.time<.1){
    cpuStep(s,prepare(s));
    if(s.step%5===0)yield '접촉각 '+theta+'° · '+s.time.toFixed(3)+' s';
  }
  const rows=new Map();
  for(let i=0;i<s.n;i++){
    const y=s.y[i],r=Math.hypot(s.x[i],s.z[i]);
    if(y<=d)continue;
    const k=Math.floor(y/d);
    if(!rows.has(k)||rows.get(k)[0]<r)rows.set(k,[r,y]);
  }
  const angle=contactAngle([...rows.values()]);
  return ['접촉각 '+theta+'°',angle==null?'윤곽 부족':angle.toFixed(1)+'° · 0.1초 관측',
    angle==null?null:Math.abs(angle-theta)<=10];
}
export const pressureReference=()=>['자유 액적 10 mm','기준 '+laplace(.072,.01).toFixed(1)+' Pa · 압력 스케일 미검증',null];
