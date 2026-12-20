// 해석식의 기울기가 사라지는 모서리와 긴 횡단은 삼각형 BVH로 재검사한다.
import {BufferAttribute,BufferGeometry,Vector3,Ray,DoubleSide} from 'three';
import {MeshBVH} from 'three-mesh-bvh';
import {model,extract,validateMesh} from './compile.js';

const trees=new WeakMap();
// 대조 실험의 고해상도 메시가 모든 용기에 누적되지 않게 최근 두 종류만 보관한다.
const referenceTrees=new Map();
function tree(c){
  const spec=model(c.type),step=c.meshStepMm;
  if(step!=null&&step!==1&&step!==.5)throw RangeError('벽 메시 간격은 1 또는 0.5 mm여야 합니다.');
  const cache=step?referenceTrees:trees;
  const key=step?[c.type,spec.revision||1,step].join('/'):spec;
  if(!cache.has(key)){
    const mesh=extract(spec,step);
    if(step)validateMesh(mesh);
    const {position,index}=mesh;
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(position,3));
    g.setIndex(new BufferAttribute(index,1));
    if(step&&cache.size>=2)cache.delete(cache.keys().next().value);
    cache.set(key,new MeshBVH(g));
  }
  return cache.get(key);
}
// 격자 생성 시에는 법선과 삼각형 번호를 만들지 않는다. 표면의 부호는 원래 형상을 따른다.
const query=new Vector3(),nearest={point:new Vector3()};
export function exposedDistance(c,x,y,z){
  const surface=tree(c);
  const f=model(c.type).wall(x*1000,y*1000,z*1000);
  if(f===0)return 0;
  return Math.sign(f)*surface.closestPointToPoint(query.set(x,y,z),nearest).distance;
}
export function contact(c,x,y,z){
  const p=new Vector3(x,y,z),q=tree(c).closestPointToPoint(p,{});
  const sign=model(c.type).wall(x*1000,y*1000,z*1000)<0?-1:1;
  return {distance:q.distance*sign,normal:p.sub(q.point).normalize().multiplyScalar(sign).toArray(),face:q.faceIndex};
}
export function crosses(c,a,b){
  const dir=new Vector3(...b).sub(new Vector3(...a)),l=dir.length();
  if(!l)return false;
  return !!tree(c).raycastFirst(new Ray(new Vector3(...a),dir.normalize()),DoubleSide,0,l);
}

// 입자 중심에서 벽까지의 거리로 선분을 먼저 배제하고 남은 얇은 벽만 검사한다.
export function blocked(cache,i,j,d){
  const {x,y,z,dist,wall}=cache;
  if(dist[i]+dist[j]>2*d+1e-6)return false;
  const dx=x[j]-x[i],dy=y[j]-y[i],dz=z[j]-z[i],l=Math.sqrt(dx*dx+dy*dy+dz*dz);
  if(dist[i]+dist[j]>l+1e-6)return false;
  const n=Math.ceil(l/.0008);
  for(let k=1;k<n;k++){
    const t=k/n;
    if(wall(1000*(x[i]+t*dx),1000*(y[i]+t*dy),1000*(z[i]+t*dz))<0)return true;
  }
  return false;
}

// 반경 2d의 poly6을 중점 적분한다. 기울기는 PBF에서 쓰는 무차원 좌표 기준이다.
const quadratures=new Map();
function stencil(resolution){
  if(![4,8,16].includes(resolution))throw RangeError('벽 지도 해상도 오류');
  if(quadratures.has(resolution))return quadratures.get(resolution);
  const quadrature=[],n=2*resolution;
  let sum=0;
  for(let i=-n;i<n;i++)for(let j=-n;j<n;j++)for(let k=-n;k<n;k++){
    const x=(i+.5)/resolution,y=(j+.5)/resolution,z=(k+.5)/resolution,q=1-(x*x+y*y+z*z)/4;
    if(q<=0)continue;
    sum+=q**3;
    quadrature.push([x,y,z,q**3,1.5*q*q]);
  }
  quadratures.set(resolution,{quadrature,sum});
  return quadratures.get(resolution);
}
export function volumeField(d,distance,axial,resolution=4,locate,errorBound=null){
  const {quadrature,sum}=stencil(resolution);
  const nodes=new Map(),step=d/resolution;
  function sample(i,j,k){
    const key=(i*4096+j)*4096+k;
    if(nodes.has(key))return nodes.get(key);
    let b=0,u=0,v=0,w=0;
    for(const [x,y,z,r,g] of quadrature)if(distance(i*step+x*d,j*step+y*d,k*step+z*d)<0){
      b+=r;u+=x*g;v+=y*g;w+=z*g;
    }
    const row=[b/sum,u/sum,v/sum,w/sum];
    if(nodes.size>=65536)nodes.clear();
    nodes.set(key,row);
    return row;
  }
  const evaluate=(X,Y,Z)=>{
    const radius=Math.hypot(X,Z);
    const x=(axial?radius:X)/step,y=Y/step,z=axial?0:Z/step;
    const a=Math.floor(x),b=Math.floor(y),c=Math.floor(z),out=[0,0,0,0];
    for(let i=a;i<=a+1;i++)for(let j=b;j<=b+1;j++)for(let k=c;k<=c+1;k++){
      const weight=(1-Math.abs(x-i))*(1-Math.abs(y-j))*(1-Math.abs(z-k));
      if(!weight)continue;
      const row=sample(i,j,k);
      for(let l=0;l<4;l++)out[l]+=weight*row[l];
    }
    if(axial){out[3]=out[1]*Z/(radius||1);out[1]*=X/(radius||1);}
    return out;
  };
  return Object.assign(evaluate,{distance,step,d,locate,errorBound});
}

// 거리는 보간하지 않는다. 해석식의 거리 오차를 모르면 하한에 쓰지 않는다.
export function sampleWall(point,map){
  const distance=map.distance(...point),eps=map.step*.01;
  const gradient=point.map((_,k)=>{
    const p=point.slice(),q=point.slice();
    p[k]+=eps;q[k]-=eps;
    return map.distance(...p)-map.distance(...q);
  });
  const magnitude=Math.hypot(...gradient);
  const [B,...g]=map(...point);
  const region=distance<0?'solid':distance===0?'boundary':map.locate?.(...point)??'fluid';
  return {distance,normal:magnitude?gradient.map(x=>x/magnitude):null,B:Math.max(0,Math.min(1,B)),
    gradB:g.map(v=>v/map.d),errorBound:map.errorBound,region};
}
