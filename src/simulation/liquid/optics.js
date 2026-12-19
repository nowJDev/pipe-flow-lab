// 구와 광선이 만나는 길이와 반해상도 표본 수를 구한다.
export function thickness(z,r,offset,opaque){
  const span=Math.sqrt(Math.max(0,r*r-offset*offset));
  return Math.max(0,Math.min(z+span,opaque)-z+span);
}
export const resolution=(w,h)=>[Math.ceil(w/2),Math.ceil(h/2)];
export function ellipsoid(v,d){
  const speed=Math.hypot(...v),r=.84*d,a=Math.min(2.5,1+.004*speed/d);
  return {axis:speed?v.map(x=>x/speed):[0,1,0],long:r*a,short:r/Math.sqrt(a),stretch:a};
}
export function visibleSpan(ray,[front,back],[near,wall]){
  return Math.max(0,Math.min(wall,back)-Math.max(near,front))/Math.max(1e-7,Math.abs(ray[2]));
}
export function bilateral(z,i,d,mask=[]){
  if(!z[i])return 0;
  let sum=z[i],weights=1;
  for(const sign of [-1,1])for(let j=i+sign;j>=0&&j<z.length;j+=sign){
    const dz=(z[i]-z[j])/d;
    if(!z[j]||mask[i]!==mask[j]||Math.abs(dz)>2)break;
    const w=Math.exp(-.5*((i-j)**2/4+dz*dz));
    sum+=w*z[j];weights+=w;
  }
  return sum/weights;
}
export function waterLight(cosine,h,absorption=[3,1,.5]){
  if(h<0||absorption.some(k=>k<0||!Number.isFinite(k)))throw RangeError('물의 흡광 계수 또는 두께 오류');
  const f0=(.333/2.333)**2;
  return {f:f0+(1-f0)*(1-Math.min(1,Math.max(0,cosine)))**5,t:absorption.map(k=>Math.exp(-k*h))};
}

// 두 용기의 벽보다 높은 자유 낙하 구간에서만 노즐 단면의 시각적 수축을 허용한다.
export function freeJet({cups,nozzle,height,d}){
  const top=Math.max(...cups.map(c=>c.shape||c.a||c.rx||c.ry?Infinity:c.y+c.H));
  return [nozzle,height-.006,top+2*d];
}
