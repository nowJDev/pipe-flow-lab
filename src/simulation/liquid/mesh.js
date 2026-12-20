// 물리 좌표에서 커널장을 생성하고 Three.js의 Marching Cubes로 등면을 추출한다.
import {MarchingCubes} from 'three/addons/objects/MarchingCubes.js';
import {levelStats} from './optics.js';
import {kernel} from './neighbors.js';
import {local,radius,lip} from './vessels.js';

const empty=reason=>({triangles:0,positions:new Float32Array(),normals:new Float32Array(),reason});
export function polygonize(field,n,origin,cellSize,max,iso=.5){
  const mc=new MarchingCubes(n,{flatShading:false},false,false,max+1);
  try{
    mc.field.set(field);mc.isolation=iso;mc.update();
    const triangles=mc.count/3;
    if(triangles>max)return empty('삼각형 한도 초과');
    const positions=mc.positionArray.slice(0,mc.count*3),normals=mc.normalArray.slice(0,mc.count*3);
    for(let i=0;i<positions.length;i+=3){
      const len=Math.hypot(normals[i],normals[i+1],normals[i+2]);
      if(!(len>0))return empty('법선 복원 실패');
      for(let j=0;j<3;j++){
        positions[i+j]=origin[j]+(positions[i+j]+1)*.5*n*cellSize;
        normals[i+j]/=len;
      }
    }
    return {triangles,positions,normals,origin,cellSize,reason:triangles?'':'등면 없음'};
  }finally{mc.geometry.dispose();}
}
function inside(c,x,y,z){
  const [a,b,h]=local(c,x,y,z),t=Math.atan2(h,a);
  return b>=0&&b<=lip(c,t)&&a*a+h*h<=radius(c,b,t)**2;
}
export function buildSurface(sample,{cup},resolution=64,budget=100000){
  const {step,d,n,buffer}=sample,N=resolution;
  if(!cup||cup.shape)return {step,...empty('격실과 특수 형상은 수면 표시를 사용합니다.')};
  if(![32,64,96,128].includes(N)||!Number.isInteger(budget)||budget<1||budget>100000)
    return {step,...empty('메시 자원 한도 초과')};
  const a=new Float32Array(buffer),ids=new Uint32Array(buffer),indices=[];
  const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
  for(let i=0;i<n;i++){
    const k=i*12;
    if((ids[k+10]&3)!==2||!inside(cup,a[k],a[k+1],a[k+2]))continue;
    indices.push(i);
    for(let j=0;j<3;j++){lo[j]=Math.min(lo[j],a[k+j]);hi[j]=Math.max(hi[j],a[k+j]);}
  }
  if(!indices.length)return {step,...empty('모인 물 없음')};
  const h=(Math.max(...hi.map((v,j)=>v-lo[j]))+4*d)/(N-6);
  const origin=lo.map((v,j)=>(v+hi[j]-N*h)/2),field=new Float32Array(N**3);
  const reach=Math.ceil(2*d/h);
  for(const i of indices){
    const k=i*12,x=a[k],y=a[k+1],z=a[k+2];
    const [ix,iy,iz]=origin.map((v,j)=>Math.round((a[k+j]-v)/h));
    for(let r=iz-reach;r<=iz+reach;r++)for(let t=iy-reach;t<=iy+reach;t++)for(let u=ix-reach;u<=ix+reach;u++){
      const X=origin[0]+u*h,Y=origin[1]+t*h,Z=origin[2]+r*h;
      const q=1-((X-x)**2+(Y-y)**2+(Z-z)**2)/(4*d*d);
      if(q>0&&inside(cup,X,Y,Z))field[u+N*(t+N*r)]+=kernel*q*q*q;
    }
  }
  const actualMl=indices.length*d**3*1e6;
  const evaluate=iso=>{
    const result=polygonize(field,N,origin,h,budget,iso);
    const {volumeMl,reason}=closedVolume(result);
    const level=['glass','tall'].includes(cup.type)&&!cup.a&&!cup.rx&&!cup.ry?levelStats(result,cup,actualMl):null;
    return {iso,volumeMl,level,result,reason:result.reason||reason};
  };
  const base=evaluate(.5);
  const fit=fitIso(iso=>iso===.5?base:evaluate(iso),actualMl);
  const fail=fit.volumeMl==null?fit.reason:
    base.level&&(!fit.level||fit.level.rms>base.level.rms+1e-9)?'상면 RMS 증가':
    base.level&&fit.level.relativeError>base.level.relativeError?'수위 환산 오차 증가':null;
  const selected=fail?base:fit;
  const report=({iso,volumeMl,level})=>({iso,volumeMl,level,relativeError:volumeMl==null?null:Math.abs(volumeMl/actualMl-1)});
  const audit={actualMl,base:report(base),candidate:report(fit),selected:report(selected),fail};
  audit.passed=!fit.level?null:!fail&&Math.max(audit.candidate.relativeError,fit.level.relativeError)<=.01;
  const output=base.volumeMl===null?empty(base.reason+' · 수면 유지'):selected.result;
  return {step,indices:Uint32Array.from(indices),...output,audit};
}

// 같은 좌표를 공유하는 유향 모서리는 반대 방향과 정확히 한 번 짝을 이루어야 한다.
export function closedVolume({positions:p}){
  const reject=reason=>({volumeMl:null,reason});
  if(!p?.length||p.length%9)return reject('삼각형 없음');
  const vertices=new Map(),edges=new Map();
  const index=i=>{
    const key=p[i]+'/'+p[i+1]+'/'+p[i+2];
    if(!vertices.has(key))vertices.set(key,vertices.size);
    return vertices.get(key);
  };
  let sum=0;
  for(let i=0;i<p.length;i+=9){
    const ids=[index(i),index(i+3),index(i+6)];
    for(let k=0;k<3;k++){
      const a=ids[k],b=ids[(k+1)%3],key=Math.min(a,b)*p.length+Math.max(a,b);
      const sign=a<b?1:-1;
      if(a===b||edges.has(key)&&edges.get(key)!==-sign)return reject('퇴화 또는 방향 불일치');
      edges.set(key,edges.has(key)?0:sign);
    }
    const ax=p[i]-p[0],ay=p[i+1]-p[1],az=p[i+2]-p[2];
    const bx=p[i+3]-p[0],by=p[i+4]-p[1],bz=p[i+5]-p[2];
    const cx=p[i+6]-p[0],cy=p[i+7]-p[1],cz=p[i+8]-p[2];
    sum+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx);
  }
  for(const count of edges.values())if(count)return reject('열린 메시');
  if(!Number.isFinite(sum)||!sum)return reject('체적 오류');
  return {volumeMl:Math.abs(sum)*1e6/6,reason:''};
}

export function fitIso(evaluate,actualMl){
  const reject=reason=>({volumeMl:null,reason});
  const base=evaluate(.5);
  if(!(base.volumeMl>0&&actualMl>0))return reject(base.reason||'체적 자료 없음');
  if(Math.abs(base.volumeMl/actualMl-1)<.001)return base;
  let lo=base.volumeMl>actualMl?base:evaluate(.2),hi=base.volumeMl>actualMl?evaluate(.8):base;
  if(!lo.volumeMl||!hi.volumeMl)return reject(lo.reason||hi.reason);
  if(lo.volumeMl<actualMl||hi.volumeMl>actualMl)return reject('목표 체적 구간 없음');
  let best=base;
  for(let i=0;i<10;i++){
    const candidate=evaluate((lo.iso+hi.iso)/2);
    if(!candidate.volumeMl)return reject(candidate.reason);
    if(candidate.volumeMl<hi.volumeMl||candidate.volumeMl>lo.volumeMl)return reject('비단조 체적');
    if(Math.abs(candidate.volumeMl-actualMl)<Math.abs(best.volumeMl-actualMl))best=candidate;
    if(Math.abs(best.volumeMl/actualMl-1)<.001)break;
    if(candidate.volumeMl>actualMl)lo=candidate;else hi=candidate;
  }
  return best;
}
