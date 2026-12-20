// 고정 축 순서 XYZ와 기존 시계 방향 기울기를 단위 쿼터니언으로 통합한다.
import {Quaternion,Euler,Matrix4} from 'three';
export const rotation=c=>new Quaternion().setFromEuler(new Euler(c.rx||0,c.ry||0,-c.a,'ZYX')).normalize();
export const interpolate=(c,t,f)=>rotation(c).slerp(rotation(t),f).normalize();
export function angular(c,t,dt){
  const q=rotation(t).multiply(rotation(c).invert());
  const l=Math.hypot(q.x,q.y,q.z),sign=q.w<0?-1:1;
  const k=l>1e-12?sign*2*Math.atan2(l,Math.abs(q.w))/(l*dt):0;
  return [q.x*k,q.y*k,q.z*k];
}
export function aim(c,t,dt){
  const angle=rotation(c).angleTo(rotation(t));
  if(angle<=2.3*dt+1e-7)return {rx:t.rx||0,ry:t.ry||0,a:t.a,done:true};
  const e=new Euler().setFromQuaternion(interpolate(c,t,2.3*dt/angle),'ZYX');
  return {rx:e.x,ry:e.y,a:-e.z,done:false};
}
const cache=new WeakMap();
export function matrix(c){
  let v=cache.get(c);
  if(!v||v.x!==c.rx||v.y!==c.ry||v.a!==c.a){
    v={x:c.rx,y:c.ry,a:c.a,m:new Matrix4().makeRotationFromQuaternion(rotation(c)).elements};
    cache.set(c,v);
  }
  return v.m;
}
export function bounds(c){
  if(c.bounds)return c.bounds;
  const r=c.type==='square'?.046:c.type==='beaker'?.046:c.R+.002;
  return [c.type==='mug'?-.075:-r,-c.base,-r,r,c.H,r];
}
export function extent(c){
  const b=bounds(c),m=matrix(c),a=[0,0,0,0,0,0];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const v=m[i+j*4],l=v*b[j],r=v*b[j+3];
    a[i]+=Math.min(l,r);a[i+3]+=Math.max(l,r);
  }
  return a;
}

export function poseAt(c,t,f){
  const e=new Euler().setFromQuaternion(interpolate(c,t,f),'ZYX');
  const lerp=k=>c[k]+f*(t[k]-c[k]);
  return {...c,x:lerp('x'),y:lerp('y'),z:lerp('z'),a:-e.z,rx:e.x,ry:e.y};
}
