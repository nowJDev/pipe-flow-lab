// 해석식의 기울기가 사라지는 모서리와 긴 횡단은 삼각형 BVH로 재검사한다.
import {BufferAttribute,BufferGeometry,Vector3,Ray,DoubleSide} from 'three';
import {MeshBVH} from 'three-mesh-bvh';
import {model,extract} from './compile.js';

const trees=new WeakMap();
function tree(c){
  const spec=model(c.type);
  if(!trees.has(spec)){
    const {position,index}=extract(spec);
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(position,3));
    g.setIndex(new BufferAttribute(index,1));
    trees.set(spec,new MeshBVH(g));
  }
  return trees.get(spec);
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
