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

// 이웃의 공분산에서 최대 고유벡터를 구한다. 거의 등방성이면 축을 정하지 않는다.
export function principalJet(offsets,d){
  const sphere=()=>ellipsoid([0,0,0],d);
  if(offsets.length<3)return sphere();
  const mean=[0,0,0],m=new Float64Array(9);
  for(const v of offsets)for(let j=0;j<3;j++)mean[j]+=v[j]/offsets.length;
  for(const v of offsets)for(let i=0;i<3;i++)for(let j=0;j<3;j++)
    m[3*i+j]+=(v[i]-mean[i])*(v[j]-mean[j]);
  const trace=m[0]+m[4]+m[8];
  if(!(trace>1e-8*d*d))return sphere();
  const axis=[0,0,0],major=Math.max(m[0],m[4],m[8]);
  axis[major===m[0]?0:major===m[4]?1:2]=1;
  let eig=0;
  for(let k=0;k<6;k++){
    const [x,y,z]=axis;
    const u=m[0]*x+m[1]*y+m[2]*z,v=m[3]*x+m[4]*y+m[5]*z,w=m[6]*x+m[7]*y+m[8]*z;
    eig=Math.hypot(u,v,w);
    if(!(eig>0))return sphere();
    axis[0]=u/eig;axis[1]=v/eig;axis[2]=w/eig;
  }
  if(eig<.58*trace)return sphere();
  const stretch=Math.min(2.5,Math.sqrt(2*eig/Math.max(1e-9,trace-eig)));
  return {axis,stretch,long:.84*d*stretch,short:.84*d/Math.sqrt(stretch)};
}

// 최전면 ID와 벽 마스크가 모두 같은 4방향 픽셀만 연결한다.
export function maskStats(mask,width,wall=[]){
  if(!Number.isInteger(width)||width<1||mask.length%width)throw RangeError('마스크 폭 오류');
  const seen=new Uint8Array(mask.length),stack=[];
  let components=0,empty=0,longest=0,gap=0;
  for(let y=0;y<mask.length;y+=width){
    let covered=false;
    for(let i=y;i<y+width;i++){
      if(!mask[i])continue;
      covered=true;
      if(seen[i])continue;
      components++;seen[i]=1;stack.push(i);
      while(stack.length){
        const k=stack.pop();
        for(const j of [k-width,k+width,k%width?k-1:-1,k%width===width-1?-1:k+1]){
          if(!seen[j]&&mask[j]===mask[k]&&wall[j]===wall[k]){
            seen[j]=1;stack.push(j);
          }
        }
      }
    }
    if(covered)gap=0;else{empty++;longest=Math.max(longest,++gap);}
  }
  return {components,empty,longest};
}

// 수직 원통의 중앙 절반 반경에서 위를 향하는 삼각형 꼭짓점의 수평면 편차를 측정한다.
export function levelStats({positions:p,normals:n},cup,actualMl){
  const heights=[];
  for(let i=0;i<p.length;i+=3){
    if(n[i+1]>.7&&Math.hypot(p[i]-cup.x,p[i+2]-cup.z)<=cup.R/2)heights.push(p[i+1]-cup.y);
  }
  if(heights.length<3||!(actualMl>0))return null;
  const height=heights.reduce((sum,h)=>sum+h,0)/heights.length;
  const rms=Math.sqrt(heights.reduce((sum,h)=>sum+(h-height)**2,0)/heights.length);
  const volumeMl=Math.PI*cup.R**2*height*1e6;
  return {count:heights.length,height,rms,volumeMl,relativeError:Math.abs(volumeMl/actualMl-1)};
}
