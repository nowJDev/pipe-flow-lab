// 용기 내부 단면과 화면·계산 사이의 강체 변환을 정의한다.
import {matrix,extent} from './pose.js';
import {catalog,model,compileVessel} from './geometry/compile.js';
export const names = {
  glass:'유리컵', tall:'긴 유리컵', mug:'머그컵', paper:'종이컵',
  square:'사각 컵', wine:'와인잔', beaker:'비커', bottle:'페트병',
};
export const allNames={...names,...Object.fromEntries(Object.entries(catalog).map(([id,s])=>[id,s.name]))};
export const profiles = {
  glass:[[0,40],[250000/(Math.PI*1600),40]],
  tall:[[0,30],[250000/(Math.PI*900),30]],
  mug:[[0,31],[1,33.6],[4,35],[80,35]],
  paper:[[0,25],[90,40]],
  square:[[0,32.5],[80,32.5]],
  wine:[[0,0],[6,22],[30,42],[60,40],[90,30]],
  beaker:[[0,35],[85,35]],
  bottle:[[0,31],[82,31],[100,24],[113,10],[136,10]],
};

export function nextTab(i,key,n) {
  return {Home:0,End:n-1,ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n}[key];
}

export function vessel(type,x=0,y=null,z=0,a=0) {
  const spec=model(type);
  if(spec){
    const bounds=spec.bounds.map(x=>x*.001),[l,b,n,r,H,f]=bounds;
    const R=Math.max(-l,-n,r,f),base=Math.max(0,-b);
    return {type,shape:true,bounds,x,y:y??base,z,a,H,base,R,rx:0,ry:0};
  }
  if (!Object.hasOwn(profiles,type)) throw Error('알 수 없는 용기');
  const profile=profiles[type].map(row=>row.map(v=>v/1000));
  const H=profile.at(-1)[0], base=type==='wine'?.055:.004;
  return {type,x,y:y??base,z,a,H,base,profile,R:Math.max(...profile.map(p=>p[1]))};
}
export function world(b,x,y,z) {
  if(b.rx||b.ry){
    const m=matrix(b);
    return [b.x+m[0]*x+m[4]*y+m[8]*z,b.y+m[1]*x+m[5]*y+m[9]*z,b.z+m[2]*x+m[6]*y+m[10]*z];
  }
  const c=Math.cos(b.a),s=Math.sin(b.a);
  return [b.x+c*x+s*y,b.y-s*x+c*y,b.z+z];
}
export function local(b,X,Y,Z) {
  const c=Math.cos(b.a),s=Math.sin(b.a),x=X-b.x,y=Y-b.y;
  if(b.rx||b.ry){
    const m=matrix(b),z=Z-b.z;
    return [m[0]*x+m[1]*y+m[2]*z,m[4]*x+m[5]*y+m[6]*z,m[8]*x+m[9]*y+m[10]*z];
  }
  return [x*c-y*s,x*s+y*c,Z-b.z];
}
export const lip = (b,t) => b.H-(b.type==='beaker' ? .004*spout(t) : 0);
const spout=t=>Math.max(0,1-Math.acos(Math.min(1,Math.cos(t)))*9/Math.PI);
export function radius(b,y,t=0) {
  if (b.type==='beaker') return b.R+.010*spout(t)*Math.max(0,Math.min(1,(y-.070)/.015));
  if (b.type==='square') {
    const c=Math.abs(Math.cos(t)),s=Math.abs(Math.sin(t)),a=.0265;
    const d=b.R/Math.max(c,s);
    if (d*Math.min(c,s)<=a) return d;
    const m=a*(c+s);
    return m+Math.sqrt(Math.max(0,m*m-2*a*a+.006**2));
  }
  const p=b.profile;
  for (let k=1;k<p.length;k++) if(y<=p[k][0]) {
    const [y0,r]=p[k-1];
    return r+(p[k][1]-r)*Math.max(0,(y-y0)/(p[k][0]-y0));
  }
  return p.at(-1)[1];
}
export function crossSection(b,y) {
  if(b.type==='square') return .065**2-(4-Math.PI)*.006**2;
  if(b.type!=='beaker'||y<=.07) return Math.PI*radius(b,y)**2;
  const u=.01*(y-.07)/.015;
  return Math.PI*(b.R**2+(b.R*u+u*u/3)/9);
}
export function capacity(b,h=lip(b,0)) {
  if(b.shape)return compileVessel(model(b.type)).volumeAt(h);
  const max=Math.max(0,Math.min(h,lip(b,0)));
  const points=[0,...b.profile.map(p=>p[0]).filter(y=>y>0&&y<max),max];
  if(b.type==='beaker' && max>.07) points.splice(1,0,.07);
  let sum=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],z=points[i];
    sum+=(z-a)*(crossSection(b,a)+4*crossSection(b,(a+z)/2)+crossSection(b,z))/6;
  }
  return sum*1e6;
}
export function minHeight(b,a) {
  if(b.shape||b.rx||b.ry)return Math.max(0,-extent({...b,a})[1]);
  return Math.max(0,Math.cos(a)*b.base)+Math.max(0,-Math.cos(a)*b.H)
    + Math.abs(Math.sin(a))*(b.R+(b.type==='mug'?.04:b.type==='beaker'?.012:.002));
}
