// 형상과 후류 후보를 8³ 타일로 나누고 같은 레벨의 내부 경계를 제거한다.
import { domain } from './domain.js';

const key=(d,x,y,z)=>[d,x,y,z].join(',');
const coord=v=>Math.floor(v/8);
const compare=(a,b)=>a[2]-b[2]||a[1]-b[1]||a[0]-b[0];

// 삼각형이 닿는 yz 열마다 부품별 입구와 출구 사이를 채운다.
// 얇은 벽과 반사 이웃, 표면 압력 재구성에는 최소 다섯 셀을 남긴다.
function walls(root,d,parts,add) {
  if(!parts.length) {
    const r=coord(d/8+5);
    for(let z=-r-1;z<=r;z++) for(let y=-r-1;y<=r;y++) for(let x=-r-1;x<=r;x++) add(x,y,z);
  }
  for(const {geometry} of parts) {
    const rows=new Map(),p=geometry.attributes.position;
    const points=Array.from({length:p.count},(_,i)=>
      root.basis.local(p.getX(i),p.getY(i),p.getZ(i)).map(v=>v*d));
    const ids=geometry.index?.array;
    for(let i=0;i<(ids?.length??points.length);i+=3) {
      const [a,b,c]=[0,1,2].map(j=>points[ids?ids[i+j]:i+j]);
      const lo=a.map((v,k)=>coord(Math.min(v,b[k],c[k])-5));
      const hi=a.map((v,k)=>coord(Math.max(v,b[k],c[k])+5));
      if(!lo.every((v,k)=>v>=-d/4&&hi[k]<=d/4)) throw Error('격자 경계 여유 부족');
      for(let z=lo[2];z<=hi[2];z++) for(let y=lo[1];y<=hi[1];y++) {
        const id=y+','+z;
        if(!rows.has(id)) rows.set(id,{y,z,start:lo[0],end:hi[0]});
        const row=rows.get(id);
        row.start=Math.min(row.start,lo[0]);
        row.end=Math.max(row.end,hi[0]);
      }
    }
    for(const {y,z,start,end} of rows.values()) for(let x=start;x<=end;x++) add(x,y,z);
  }
}

function candidates(root,parts,maxD,focus) {
  const levels=[];
  for(let d=maxD;d>16;d/=2) {
    const map=new Map();
    function add(x,y,z) {
      const id=key(d,x,y,z);
      if(!map.has(id)) map.set(id,{key:id,coord:[x,y,z],children:[],neighbors:[]});
    }
    if(d===maxD) walls(root,d,parts,add);
    else for(const child of levels[0].tiles) {
      // 자식 양쪽에 부모 네 셀 이상의 예측·제한 여유를 둔다.
      const [x,y,z]=child.coord.map(v=>Math.floor((v-1)/2));
      for(let k=z;k<=z+1;k++) for(let j=y;j<=y+1;j++) for(let i=x;i<=x+1;i++) add(i,j,k);
      child.parent=key(d,...child.coord.map(v=>Math.floor(v/2)));
      map.get(child.parent).children.push(child.key);
    }
    const extraTiles=[];
    for(const mask of Array.isArray(focus)?focus:[focus]) {
      if(mask?.d!==d || !mask.selected) continue;
      const stop=map.size+mask.selected;
      for(const xyz of [...mask.tiles??[],...mask.reserve??[]]) {
        if(map.size>=stop)break;
        if(xyz.length!==3||!xyz.every(Number.isSafeInteger)) throw Error('정련 블록 좌표 오류');
        const index=xyz.map(coord);
        if(!map.has(key(d,...index)))extraTiles.push(index.map(k=>k*8));
        add(...index);
      }
    }
    const tiles=[...map.values()].sort((a,b)=>compare(a.coord,b.coord));
    const a=[Infinity,Infinity,Infinity],b=a.map(v=>-v);
    for(const t of tiles) {
      t.coord.forEach((v,i)=>{a[i]=Math.min(a[i],8*v);b[i]=Math.max(b[i],8*v+8);});
      const [x,y,z]=t.coord;
      for(let k=z-1;k<=z+1;k++) for(let j=y-1;j<=y+1;j++) for(let i=x-1;i<=x+1;i++) {
        const id=key(d,i,j,k);
        if(map.has(id)&&t.key!==id) t.neighbors.push(id);
      }
    }
    if(!tiles.length || a.some((v,i)=>v<-2*d+8||b[i]>(i?2:4)*d-8)) throw Error('격자 경계 여유 부족');
    levels.unshift({d,a,b,tiles,extraTiles});
  }
  return levels;
}

function patch(parent,{d,a,b,tiles,extraTiles},planEpoch) {
  const origin=a.map((v,i)=>v/2+d-parent.offset[i]);
  const extent=b.map((v,i)=>(v-a[i])/2);
  if(origin.some((v,i)=>v<4||v+extent[i]>[parent.nx,parent.ny,parent.nz][i]-4))
    throw Error('격자 경계 여유 부족');
  const dims=extent.map(v=>2*v+4),offset=a.map(v=>v+2*d-2);
  const g=domain(null,parent.angle,d,{dims,offset});
  const active=new Uint8Array(g.size),hidden=new Uint8Array(g.size).fill(1);
  const mask=new Uint8Array(parent.size);
  const ghosts=[],faces=[],covered=[];
  const ps=[1,parent.nx,parent.nx*parent.ny],cs=[1,g.nx,g.nx*g.ny];
  for(const t of tiles) {
    t.origin=t.coord.map((v,i)=>8*v-a[i]+2);
    t.slot=g.index(...t.origin);
    const [x,y,z]=t.origin;
    for(let k=z-2;k<z+10;k++) for(let j=y-2;j<y+10;j++) {
      const start=g.index(x,j,k);
      hidden.fill(0,start-2,start+10);
      if(k>=z&&k<z+8&&j>=y&&j<y+8) active.fill(1,start,start+8);
    }
    const [u,v,w]=t.coord.map((c,i)=>4*c+d-parent.offset[i]);
    for(let k=w;k<w+4;k++) for(let j=v;j<v+4;j++) {
      const start=parent.index(u,j,k);
      mask.fill(1,start,start+4);
    }
  }
  for(let k=0;k<g.size;k++) if(!hidden[k]&&!active[k]) ghosts.push(k);
  // 공유 고스트도 한 번만 채운다. 계면 주변 두 겹은 대각선·꼭짓점까지 포함한다.
  const neighbors=[];
  for(let k=-1;k<=1;k++) for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++)
    neighbors.push(i+ps[1]*j+ps[2]*k);
  for(let k=0;k<mask.length;k++) if(mask[k]) {
    if(!parent.active[k]) throw Error('인접 격자 영역 중첩');
    parent.active[k]=0;
    parent.activeCells--;
    if(neighbors.every(s=>mask[k+s])) parent.hidden[k]=1;
  }
  for(let k=0;k<mask.length;k++) {
    if(!mask[k]||neighbors.every(s=>parent.hidden[k+s])) continue;
    const xyz=[k%parent.nx,Math.floor(k/parent.nx)%parent.ny,Math.floor(k/ps[2])];
    const fine=g.index(...xyz.map((v,i)=>2*(v-origin[i])+2));
    covered.push(k,fine);
    for(let i=0;i<3;i++) {
      if(!mask[k-ps[i]]) faces.push(k-ps[i],fine-cs[i],i,1);
      if(!mask[k+ps[i]]) faces.push(k+ps[i],fine+2*cs[i],i,-1);
    }
  }
  // 오목한 계면에서는 여러 면이 한 부모 셀에 닿는다. 보정 순서를 고정한다.
  const ordered=new Int32Array(faces.length);
  const order=Array.from({length:faces.length/4},(_,i)=>4*i).sort((a,b)=>faces[a]-faces[b]);
  order.forEach((j,i)=>{for(let s=0;s<4;s++) ordered[4*i+s]=faces[j+s];});
  return Object.assign(g,{origin,extent,active,hidden,tiles,extraTiles,planEpoch,activeCells:tiles.length*512,
    candidates:extent.reduce((n,v)=>n*v/4,1),ghosts:Uint32Array.from(ghosts),
    faces:ordered,covered:Uint32Array.from(covered)});
}

export function planTiles(root,parts,maxD,{focus,budget,planEpoch=0}) {
  const levels=candidates(root,parts,maxD,focus);
  // CPU의 교점·표시용 논리 좌표는 직육면체다. 압축 후 슬롯 수로 과소평가하지 않는다.
  const hostPlanBytes=92*levels.reduce((sum,{a,b})=>sum+b.reduce((n,v,i)=>n*(v-a[i]+4),1),root.size);
  if(hostPlanBytes>budget) throw Error('국소 격자 호스트 메모리 예산 초과');
  Object.assign(root,{active:new Uint8Array(root.size).fill(1),hidden:new Uint8Array(root.size),
    activeCells:root.size,hostPlanBytes,planEpoch});
  const result=[root];
  for(const level of levels) result.push(patch(result.at(-1),level,planEpoch));
  return result;
}
