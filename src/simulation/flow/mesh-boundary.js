// 부품 삼각형을 검증하고 바람 좌표에서 유체 연결선 양끝의 첫 벽을 찾는다.
import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { directions, opposite } from './lbm.js';

const epsilon = 1e-7;

// 표시용 이음매를 용접한다. 직접 만든 단면·익형·튜브의 열린 끝만 닫는다.
function prepare({ geometry, id, cap, kind }) {
  const points = [], faces = [], keys = new Map(), edges = new Map();
  const p = geometry.attributes.position;
  const fail = () => { throw Error(id + ' 부품의 표면 방향 또는 폐쇄 상태를 확인하세요.'); };
  const ids = Array.from({length:p.count}, (_,i) => {
    const v = new Vector3().fromBufferAttribute(p,i);
    if (!Number.isFinite(v.lengthSq())) fail();
    const key = v.toArray().map(x => Math.round(x / epsilon)).join(',');
    if (!keys.has(key)) keys.set(key,points.push(v)-1);
    return keys.get(key);
  });
  const link = (a,b) => {
    const k = a+','+b;
    if (edges.has(k)) fail();
    if (!edges.delete(b+','+a)) edges.set(k,[a,b]);
  };
  const index = geometry.index?.array ?? ids.map((_,k)=>k);
  for (let k=0; k<index.length; k+=3) {
    const a=ids[index[k]], b=ids[index[k+1]], c=ids[index[k+2]];
    if (a===b || b===c || a===c) continue;
    faces.push(a,b,c);
    link(a,b); link(b,c); link(c,a);
  }
  if (kind !== 'sheet' && edges.size) {
    if (!cap) fail();
    const next = new Map(edges.values());
    if (next.size !== edges.size) fail();
    while (next.size) {
      const start = next.keys().next().value;
      let a=start;
      const center = new Vector3(), n = points.push(center)-1;
      let count=0;
      do {
        const b=next.get(a);
        if (b===undefined) fail();
        center.add(points[a]);
        faces.push(b,a,n);
        count++;
        next.delete(a);
        a=b;
      } while (a!==start);
      center.divideScalar(count);
    }
  }
  let volume=0;
  const normal=new Vector3();
  for(let i=0;i<faces.length;i+=3)
    volume+=points[faces[i]].dot(normal.crossVectors(points[faces[i+1]],points[faces[i+2]]));
  if (!faces.length || (kind!=='sheet' && !(volume>0))) fail();
  return { points, faces };
}

export function meshIndex(parts) {
  const positions=[], indices=[], owners=[];
  const visible=parts.filter(p=>p.kind!=='visual');
  visible.forEach((part,i) => {
    const {points,faces}=prepare(part);
    const base=positions.length/3;
    for(const p of points) positions.push(p.x,p.y,p.z);
    for(const k of faces) indices.push(base+k);
    for(let j=0;j<faces.length;j+=3) owners.push(i);
  });
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);
  const bvh=new MeshBVH(geometry,{indirect:true});
  const ray=new Ray();
  function blocked(a,b) {
    ray.origin.fromArray(a);
    ray.direction.fromArray(b).sub(ray.origin);
    const length=ray.direction.length();
    ray.direction.normalize();
    return length>2*epsilon && Boolean(bvh.raycastFirst(ray,DoubleSide,epsilon,length+epsilon));
  }
  return {bvh, owners, parts:visible, blocked};
}

// 같은 모서리의 중복 적중과 접선을 제거한 뒤 부품 합집합의 출입만 남긴다.
function crossings(tree,ray) {
  const hits=tree.bvh.raycast(ray,DoubleSide).sort((a,b)=>a.distance-b.distance);
  const result=[], inside=new Set();
  for(let h=0;h<hits.length;) {
    const distance=hits[h].distance, signs=new Map();
    do {
      const hit=hits[h++], owner=tree.owners[hit.faceIndex];
      const dot=hit.face.normal.dot(ray.direction);
      if (Math.abs(dot)>epsilon) signs.set(owner,(signs.get(owner)??0)|(dot<0?1:2));
    } while(h<hits.length && hits[h].distance-distance<epsilon);
    const before=inside.size;
    let owner, sheet;
    for(const [id,sign] of signs) {
      if(sign===3) continue;
      if(tree.parts[id].kind==='sheet') { sheet=id; continue; }
      if(sign===1) inside.add(id);
      else inside.delete(id);
      owner=id;
    }
    if(Boolean(before)!==Boolean(inside.size)) result.push({distance,owner,enter:inside.size>0});
    else if(!before && sheet!==undefined) result.push({distance,owner:sheet,sheet:true,positive:signs.get(sheet)===2});
  }
  return result;
}

export function reflectionReason({nx,ny,nz,active,solid},k,[a,b,c],q,occluded) {
  if(q<epsilon) return 'near';
  if(q>=.5) return null;
  const x=k%nx-a,y=Math.floor(k/nx)%ny-b,z=Math.floor(k/(nx*ny))-c;
  if(x<0||x>=nx||y<0||y>=ny||z<0||z>=nz) return 'outside';
  const back=x+nx*(y+ny*z);
  if(solid[back]) return 'solid';
  if(active&&!active[back]) return 'inactive';
  return occluded?'occluded':null;
}

export function buildBoundary(tree,grid) {
  const {nx,ny,nz,size,D,solid,world,index,basis,inside}=grid;
  const lo=[nx,ny,nz], hi=[0,0,0], dims=[nx,ny,nz];
  const box=tree.bvh.geometry.boundingBox;
  for(const x of [box.min.x,box.max.x]) for(const y of [box.min.y,box.max.y])
    for(const z of [box.min.z,box.max.z]) grid.local(x,y,z).forEach((v,i)=>{
      lo[i]=Math.max(0,Math.min(lo[i],Math.floor(v)-2));
      hi[i]=Math.min(dims[i]-1,Math.max(hi[i],Math.ceil(v)+2));
    });

  solid.fill(0);
  const cut=new Map(), ray=new Ray();
  function mark(x,y,z,i,q,hit) {
    if(!inside(x,y,z)) return;
    const k=index(x,y,z);
    if(solid[k]) return;
    const key=k*19+i;
    if(!cut.has(key) || cut.get(key).q>q)
      cut.set(key,{q:q<epsilon?0:Math.min(1,q),owner:hit.owner,sheet:hit.sheet,near:q<epsilon});
  }
  // 한 줄의 모든 링크가 BVH 탐색 한 번을 공유한다. 첫 x축 순회로 고체 마스크를 만든다.
  for(let i=1;i<19;i+=2) {
    const [a,b,c]=directions[i];
    const step=Math.hypot(a,b,c)/D;
    ray.direction.fromArray(basis.world(a,b,c)).normalize();
    for(let z=lo[2];z<=hi[2];z++) for(let y=lo[1];y<=hi[1];y++) for(let x=lo[0];x<=hi[0];x++) {
      if(x-a>=lo[0] && y-b>=lo[1] && y-b<=hi[1] && z-c>=lo[2] && z-c<=hi[2]) continue;
      ray.origin.fromArray(world(x,y,z)).addScaledVector(ray.direction,-4);
      const hits=crossings(tree,ray);
      let start;
      for(const hit of hits) {
        const t=(hit.distance-4)/step;
        if(i===1 && !hit.sheet) {
          if(hit.enter) start=Math.ceil(x+t-epsilon);
          else if(start!==undefined) {
            for(let u=Math.max(0,start);u<=Math.min(nx-1,x+t+epsilon);u++) solid[index(u,y,z)]=1;
            start=undefined;
          }
        }
        const center=Math.round(t);
        const aligned=Math.abs(t-center)<epsilon;
        const left=aligned ? center-Number(!hit.sheet||hit.positive) : Math.floor(t);
        const right=aligned && !hit.sheet ? center+1 : left+1;
        if(hit.enter || hit.sheet) mark(x+a*left,y+b*left,z+c*left,i,t-left,hit);
        if(!hit.enter || hit.sheet) mark(x+a*right,y+b*right,z+c*right,opposite[i],right-t,hit);
      }
    }
  }

  // 이음매와 일치한 광선은 반올림에 따라 한쪽 면을 놓칠 수 있다.
  // 고체 쪽에서 누락된 링크만 유체 중심에서 다시 쏜다. 교점을 만들 수 없으면 중단한다.
  for(let k=0;k<size;k++) {
    if(!solid[k]) continue;
    for(let i=1;i<19;i++) {
      const [a,b,c]=directions[i];
      const from=k-a-nx*(b+ny*c);
      if(solid[from] || cut.has(19*from+i)) continue;
      const x=from%nx, y=Math.floor(from/nx)%ny, z=Math.floor(from/(nx*ny));
      const v=world(x,y,z);
      const len=Math.hypot(a,b,c)/D;
      ray.origin.fromArray(v);
      ray.direction.fromArray(world(x+a,y+b,z+c)).sub(ray.origin).normalize();
      let hit=tree.bvh.raycastFirst(ray,DoubleSide,0,len+epsilon);
      // 상자 모서리에 정확히 평행할 때 허용오차 안에서 양쪽의 극한을 검사한다.
      for(const sign of [-1,1]) {
        if(hit) break;
        ray.origin.fromArray(v).addScalar(sign*epsilon*0.001);
        hit=tree.bvh.raycastFirst(ray,DoubleSide,0,len+epsilon);
      }
      if(!hit) throw Error('고체 경계 교점 누락 · '+from+'/'+i);
      mark(x,y,z,i,hit.distance/len,{owner:tree.owners[hit.faceIndex]});
    }
  }

  const counts=Object.fromEntries(tree.parts.map(p=>[p.group??p.id,0]));
  const offsets=new Uint32Array(size+1), keys=[...cut.keys()].sort((a,b)=>a-b);
  const dirs=[], distances=[], original=[], ids=[], flags=[];
  const fallbackByPart={...counts}, hitsById=Object.fromEntries(tree.parts.map(p=>[p.id,0]));
  const fallbackById={...hitsById}, fallbackReasons={},fallbackCauses={};
  let fallback=0;
  for(const key of keys) {
    const k=Math.floor(key/19), i=key%19;
    if(solid[k]) continue;
    const hit=cut.get(key), part=tree.parts[hit.owner];
    const blocked=reflectionReason(grid,k,directions[i],hit.q,cut.has(19*k+opposite[i]));
    if(blocked) {
      fallbackReasons[blocked]=(fallbackReasons[blocked]??0)+1;
      const causes=fallbackCauses[part.id]??={};
      causes[blocked]=(causes[blocked]??0)+1;
    }
    if(blocked) { fallback++; fallbackById[part.id]++; fallbackByPart[part.group??part.id]++; }
    hitsById[part.id]++;
    offsets[k+1]++;
    dirs.push(i);
    ids.push(hit.owner);
    original.push(hit.q);
    distances.push(blocked?0.5:hit.q);
    flags.push(Number(Boolean(hit.sheet))+(blocked?2:0));
    counts[part.group??part.id]++;
  }
  for(let k=1;k<=size;k++) offsets[k]+=offsets[k-1];
  const q=Float32Array.from(distances);
  function distance(k,i) {
    for(let t=offsets[k];t<offsets[k+1];t++) if(dirs[t]===i) return q[t];
    return 0;
  }
  const boundary={offsets,directions:Uint8Array.from(dirs),partIds:Uint32Array.from(ids),
    flags:Uint8Array.from(flags),q,qGeom:Float32Array.from(original),counts,hitsById,fallbackById,fallbackReasons,fallbackCauses,fallbackByPart,distance,fallback,tree,solid};
  grid.boundary=boundary;
  return boundary;
}

// 한 표본의 복원에 쓰인 셀에서 같은 부품이 소유한 링크만 센다.
export function localFallback(boundary,cells,partId) {
  if(!boundary?.offsets) return null;
  const {tree,offsets,flags,partIds}=boundary;
  let count=0, blocked=0;
  for(const k of new Set(cells)) for(let j=offsets[k];j<offsets[k+1];j++) {
    if(tree.parts[partIds[j]].id!==partId) continue;
    count++;
    if(flags[j]&2) blocked++;
  }
  return count?blocked/count:null;
}

// 세분화 후보 셀은 거리와 삼각형-상자 교차를 함께 검사한다.
export function cellSurface(tree,grid,x,y,z) {
  const point=new Vector3(...grid.world(x,y,z));
  const near=tree.bvh.closestPointToPoint(point,{},0,2/grid.D);
  if(!near) return null;
  const r=0.5/grid.D, box=new Box3(new Vector3(-r,-r,-r),new Vector3(r,r,r));
  const matrix=new Matrix4().makeBasis(...[[1,0,0],[0,1,0],[0,0,1]].map(v=>new Vector3(...grid.basis.world(...v))));
  matrix.setPosition(point);
  return { distance:(grid.solid[grid.index(x,y,z)]?-1:1)*near.distance,
    intersects:tree.bvh.intersectsBox(box,matrix) };
}
