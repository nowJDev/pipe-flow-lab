// 물리 좌표에서 커널장을 생성하고 Three.js의 Marching Cubes로 등면을 추출한다.
import {MarchingCubes} from 'three/addons/objects/MarchingCubes.js';
import {kernel} from './neighbors.js';
import {local,radius,lip} from './vessels.js';

const empty=reason=>({triangles:0,positions:new Float32Array(),normals:new Float32Array(),reason});
export function polygonize(field,n,origin,cellSize,max){
  const mc=new MarchingCubes(n,{flatShading:false},false,false,max+1);
  try{
    mc.field.set(field);mc.isolation=.5;mc.update();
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
  const result=polygonize(field,N,origin,h,budget);
  return {step,indices:Uint32Array.from(indices),...result};
}
