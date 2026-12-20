// 격자와 독립된 삼각형 적분점과 정점 투영 가중치를 생성한다.
import { DoubleSide, Ray, Vector3 } from 'three';

export const sampleVersion='tri-1';

// 바깥쪽에서 시작한 광선의 부품별 첫 교차가 출구면 해당 고체 안에 있다.
function exposure(tree) {
  if(!tree?.bvh || tree.parts.length===1) return ()=>true;
  const ray=new Ray(), seen=new Set();
  ray.direction.set(1,.38197,.75488).normalize();
  return (point,n)=>{
    ray.origin.copy(point).addScaledVector(n,5e-7);
    seen.clear();
    const hits=tree.bvh.raycast(ray,DoubleSide).sort((a,b)=>a.distance-b.distance);
    for(const hit of hits) {
      const owner=tree.owners[hit.faceIndex];
      if(seen.has(owner) || tree.parts[owner].kind==='sheet') continue;
      const dot=hit.face.normal.dot(ray.direction);
      if(Math.abs(dot)<1e-8) return null;
      if(dot>0) return false;
      seen.add(owner);
    }
    return true;
  };
}

// 공유 변을 따라 연결된 부드러운 면만 사용한다. 판의 반대쪽과 부품 경계는 독립적이다.
export function estimateCurvature(samples) {
  const edges=new Map(), faces=new Map();
  for(const p of samples) {
    const key=p.partId+':'+p.side+':'+p.localTriangle;
    let f=faces.get(key);
    if(!f) {
      f={center:[0,0,0],area:0,normal:p.normal,neighbors:new Set(),rows:[]};
      faces.set(key,f);
      for(let i=0;i<3;i++) {
        const a=p.indices[i],b=p.indices[(i+1)%3];
        const edge=[p.partId,p.side,Math.min(a,b),Math.max(a,b)].join(':');
        const other=edges.get(edge);
        if(other) { f.neighbors.add(other); other.neighbors.add(f); }
        else edges.set(edge,f);
      }
    }
    f.rows.push(p);
    f.area+=p.areaD2;
    for(let i=0;i<3;i++) f.center[i]+=p.areaD2*p.pointD[i];
  }
  for(const f of faces.values()) f.center=f.center.map(x=>x/f.area);
  for(const f of faces.values()) {
    let sum=0,n=0;
    for(const g of f.neighbors) {
      const dot=f.normal.reduce((s,v,i)=>s+v*g.normal[i],0);
      const distance=Math.hypot(...f.center.map((v,i)=>v-g.center[i]));
      if(dot<Math.SQRT1_2||distance<1e-8) continue;
      sum+=Math.acos(Math.min(1,dot))/distance;
      n++;
    }
    for(const p of f.rows) p.curvature=n?sum/n:0;
  }
}

export function surfaceSamples(geometry,tree,partitionTree=tree) {
  const {position,normal}=geometry.attributes;
  const ranges=geometry.userData.ranges ?? [{id:'mesh',start:0,first:0,count:(geometry.index?.count??position.count)/3}];
  const visible=exposure(tree), samples=[], byPart={};
  const partition=partitionTree===tree?visible:exposure(partitionTree);
  let areaD2=0;
  for(const {id:partId,first,count,start,kind} of ranges) {
    const sheet=(tree?.parts?.find(p=>p.id===partId)?.kind??kind)==='sheet';
    const part=byPart[partId]={requested:0,exposed:0,degenerate:0,buried:0,uncertain:0,
      requestedAreaD2:0,areaD2:0,buriedAreaD2:0,uncertainAreaD2:0};
    for(let t=first;t<first+count;t++) {
      const indices=[0,1,2].map(i=>geometry.index?.getX(3*t+i)??3*t+i);
      const localTriangle=indices.map(i=>i-start).sort((a,b)=>a-b).join('.');
      const vertices=indices.map(i=>new Vector3().fromBufferAttribute(position,i));
      const [a,b,c]=vertices;
      const face=b.clone().sub(a).cross(c.clone().sub(a));
      const area=face.length()/2;
      if(!(area>1e-16)) { part.degenerate++; continue; }
      face.normalize();
      const curved=normal && indices.some(i=>face.dot(new Vector3().fromBufferAttribute(normal,i))<.97);
      for(const side of sheet?[1,-1]:[1]) {
        const n=face.clone().multiplyScalar(side);
        const split=(v,bary,path,weight)=>{
          const lengths=v.map((p,i)=>p.distanceToSquared(v[(i+1)%3]));
          const longest=Math.max(...lengths);
          const point=v[0].clone().add(v[1]).add(v[2]).multiplyScalar(1/3);
          const inPlan=partition(point,n);
          const partial=partitionTree && path.length<6 && v.some(p=>partition(p.clone().lerp(point,.04),n)!==inPlan);
          if(path.length<7 && (partial || weight>.001 || longest>(curved ? .06 : .1)**2)) {
            const i=lengths.indexOf(longest), j=(i+1)%3;
            const mid=v[i].clone().lerp(v[j],.5);
            const coords=bary[i].map((x,k)=>(x+bary[j][k])/2);
            for(const index of [i,j]) {
              const child=v.slice(), sub=bary.slice();
              child[index]=mid;
              sub[index]=coords;
              split(child,sub,path+(index===i?'0':'1'),weight/2);
            }
            return;
          }
          part.requested++;
          part.requestedAreaD2+=weight;
          const exposed=partitionTree===tree?inPlan:visible(point,n);
          if(exposed===null) {
            part.uncertain++;
            part.uncertainAreaD2+=weight;
            return;
          }
          if(!exposed) {
            part.buried++;
            part.buriedAreaD2+=weight;
            return;
          }
          const barycentric=bary[0].map((x,i)=>(x+bary[1][i]+bary[2][i])/3);
          samples.push({id:[sampleVersion,partId,localTriangle,side,path].join(':'),partId,
            localTriangle,side,subdivisionPath:path,barycentric,pointD:point.toArray(),normal:n.toArray(),
            areaD2:weight,indices});
          part.exposed++;
          part.areaD2+=weight;
          areaD2+=weight;
        };
        split(vertices,[[1,0,0],[0,1,0],[0,0,1]],'',area);
      }
    }
  }
  return {samples,byPart,areaD2,sampleVersion};
}

export function projectSurface(geometry,samples,values,valid) {
  const size=geometry.attributes.position.count;
  const sum=new Float64Array(size), weights=new Float64Array(size);
  const Cp=new Float32Array(size), surfaceValid=new Uint8Array(size);
  for(let i=0;i<samples.length;i++) {
    if(!valid[i]) continue;
    const {areaD2,indices,barycentric}=samples[i];
    for(let k=0;k<3;k++) {
      const j=indices[k], w=areaD2*barycentric[k];
      weights[j]+=w;
      sum[j]+=w*values[i];
    }
  }
  for(let j=0;j<size;j++) if(weights[j]) {
    Cp[j]=sum[j]/weights[j];
    surfaceValid[j]=1;
  }
  return {Cp,surfaceValid};
}

// 저장한 교집합의 표본으로만 부호 차이와 절대 차이를 따로 정점에 투영한다.
export function projectPolicy(size,pairs,ids){
  const selected=new Set(ids);
  const mask=pairs.map(p=>selected.has(p.id)&&Number.isFinite(p.deltaCp));
  const geometry={attributes:{position:{count:size}}};
  const signed=projectSurface(geometry,pairs,pairs.map(p=>p.deltaCp),mask);
  signed.absolute=projectSurface(geometry,pairs,pairs.map(p=>Math.abs(p.deltaCp)),mask).Cp;
  return signed;
}
