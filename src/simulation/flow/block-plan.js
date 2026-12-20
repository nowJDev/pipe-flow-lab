// 형상과 후류 후보를 8³ 타일로 나누고 같은 레벨의 내부 경계를 제거한다.
import { domain } from './domain.js';

const key=(d,x,y,z)=>[d,x,y,z].join(',');
const coord=v=>Math.floor(v/8);
const compare=(a,b)=>a[2]-b[2]||a[1]-b[1]||a[0]-b[0];

// 타일 내부는 연속된 512개 슬롯이고 두 층 고스트는 2³ 단위로 한 번만 배정한다.
export function tileDirectory(tiles) {
  const sorted=tiles.map(t=>t.coord).sort(compare),pages=new Map();
  for(const [i,coord] of sorted.entries()) {
    if(coord.length!==3||coord.some(v=>!Number.isSafeInteger(v)||Math.abs(v)>1e6)) throw RangeError('타일 좌표 오류');
    const id=key(0,...coord);
    if(pages.has(id)) throw RangeError('타일 중복');
    pages.set(id,512*i);
  }
  let slots=512*tiles.length,bytes=16*tiles.length;
  for(const [x,y,z] of sorted) {
    for(let k=4*z-1;k<4*z+5;k++) for(let j=4*y-1;j<4*y+5;j++) for(let i=4*x-1;i<4*x+5;i++) {
      const id=key(0,coord(2*i),coord(2*j),coord(2*k));
      let halo=pages.get(id);
      if(typeof halo==='number') continue;
      if(!halo) {
        halo=new Int32Array(64).fill(-1);
        pages.set(id,halo);
        bytes+=16+halo.byteLength;
      }
      const offset=(i&3)+4*(j&3)+16*(k&3);
      if(halo[offset]===-1) {
        halo[offset]=slots;
        slots+=8;
      }
    }
  }
  if(slots*19>=0x80000000) throw RangeError('타일 분포 주소 한도 초과');
  function lookup(x,y,z) {
    const base=pages.get(key(0,coord(x),coord(y),coord(z)));
    if(base===undefined) return -1;
    if(typeof base==='number') return base+(x&7)+8*(y&7)+64*(z&7);
    const start=base[(x>>1&3)+4*(y>>1&3)+16*(z>>1&3)];
    return start===-1?-1:start+(x&1)+2*(y&1)+4*(z&1);
  }
  return {lookup,slots,bytes,interior:tiles.length*512};
}

// 삼각형이 닿는 yz 열마다 부품별 입구와 출구 사이를 채운다.
// 얇은 벽과 반사 이웃, 표면 압력 재구성에는 최소 다섯 셀을 남긴다.
function clip(poly,axis,edge,sign) {
  const result=[];
  for(let i=0;i<poly.length;i++) {
    const a=poly[i], b=poly[(i+1)%poly.length];
    const insideA=(a[axis]-edge)*sign>=0;
    if(insideA) result.push(a);
    if(insideA!==((b[axis]-edge)*sign>=0)) {
      const t=(edge-a[axis])/(b[axis]-a[axis]);
      result.push(a.map((v,j)=>v+(b[j]-v)*t));
    }
  }
  return result;
}

// 교점이 사라진 부품을 정점 하나로 대표하지 않고 각 삼각형에 닿는 타일을 보존한다.
export function triangleTiles(root,d,parts,pad=0) {
  const found=new Map();
  for(const {geometry} of parts) {
    const p=geometry.attributes.position,ids=geometry.index?.array;
    const points=Array.from({length:p.count},(_,i)=>
      root.basis.local(p.getX(i),p.getY(i),p.getZ(i)).map(v=>(v-(root.shiftD??0))*d));
    for(let t=0;t<(ids?.length??points.length);t+=3) {
      const tri=[0,1,2].map(k=>points[ids?ids[t+k]:t+k]);
      const lo=[0,1,2].map(k=>coord(Math.min(...tri.map(p=>p[k]))-pad));
      const hi=[0,1,2].map(k=>coord(Math.max(...tri.map(p=>p[k]))+pad));
      for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++){
        let poly=clip(clip(tri,1,y*8-pad,1),1,y*8+8+pad,-1);
        poly=clip(clip(poly,2,z*8-pad,1),2,z*8+8+pad,-1);
        if(!poly.length)continue;
        const xs=poly.map(v=>v[0]);
        for(let x=coord(Math.min(...xs)-pad);x<=coord(Math.max(...xs)+pad);x++)
          found.set(key(d,x,y,z),[8*x,8*y,8*z]);
      }
    }
  }
  return [...found.values()].sort(compare);
}

function walls(root,d,parts,add,exact=false,padding=5) {
  if(!parts.length) {
    const r=coord(d/8+5);
    for(let z=-r-1;z<=r;z++) for(let y=-r-1;y<=r;y++) for(let x=-r-1;x<=r;x++) add(x,y,z);
  }
  // 가장 가까운 셀 중심은 타일 경계에서 반 셀 안쪽이다. 오차 한계에 걸친 중심도 포함한다.
  const pad=exact?padding-.5+1e-7:padding;
  for(const {geometry} of parts) {
    const rows=new Map(),p=geometry.attributes.position;
    const points=Array.from({length:p.count},(_,i)=>
      root.basis.local(p.getX(i),p.getY(i),p.getZ(i)).map(v=>(v-(root.shiftD??0))*d));
    const ids=geometry.index?.array;
    for(let i=0;i<(ids?.length??points.length);i+=3) {
      const [a,b,c]=[0,1,2].map(j=>points[ids?ids[i+j]:i+j]);
      const lo=a.map((v,k)=>coord(Math.min(v,b[k],c[k])-pad));
      const hi=a.map((v,k)=>coord(Math.max(v,b[k],c[k])+pad));
      if(!lo.every((v,k)=>v>=-d/4&&hi[k]<=d/4)) throw Error('격자 경계 여유 부족');
      for(let z=lo[2];z<=hi[2];z++) for(let y=lo[1];y<=hi[1];y++) {
        let start=lo[0],end=hi[0];
        if(exact) {
          // 완충 폭을 유지한 채 y,z 열에 속하는 삼각형 부분만 x축에 투영한다.
          let poly=clip(clip([a,b,c],1,y*8-pad,1),1,y*8+8+pad,-1);
          poly=clip(clip(poly,2,z*8-pad,1),2,z*8+8+pad,-1);
          if(!poly.length) continue;
          const xs=poly.map(v=>v[0]);
          start=coord(Math.min(...xs)-pad);
          end=coord(Math.max(...xs)+pad);
        }
        const id=y+','+z;
        if(!rows.has(id)) rows.set(id,{y,z,start,end});
        const row=rows.get(id);
        row.start=Math.min(row.start,start);
        row.end=Math.max(row.end,end);
      }
    }
    for(const {y,z,start,end} of rows.values()) for(let x=start;x<=end;x++) add(x,y,z);
  }
}

export function tileCandidates(root,parts,maxD,focus,ownerD,preview=false,padding=5) {
  const levels=[];
  for(let d=maxD;d>16;d/=2) {
    const map=new Map();
    function add(x,y,z) {
      const id=key(d,x,y,z);
      if(!map.has(id)) map.set(id,{key:id,coord:[x,y,z],children:[],neighbors:[]});
    }
    const owned=ownerD?parts.filter(p=>ownerD[p.id]===d):parts;
    if(ownerD?owned.length:d===maxD) walls(root,d,owned,add,Boolean(ownerD),padding);
    const masks=Array.isArray(focus)?focus:[focus];
    for(const mask of masks) if(mask?.d===d) for(const p of mask.required??[]) {
      if(p.length!==3||p.some(x=>!Number.isSafeInteger(x)||x%8))throw Error('보호 타일 좌표 오류');
      add(...p.map(coord));
    }
    const mandatory=new Set(map.keys());
    if(d!==maxD) for(const child of levels[0].tiles) {
      // 자식 양쪽에 부모 네 셀 이상의 예측·제한 여유를 둔다.
      const [x,y,z]=child.coord.map(v=>Math.floor((v-1)/2));
      for(let k=z;k<=z+1;k++) for(let j=y;j<=y+1;j++) for(let i=x;i<=x+1;i++) add(i,j,k);
      child.parent=key(d,...child.coord.map(v=>Math.floor(v/2)));
      // 다섯 셀 벽 완충 영역과 자식 교환층이 겹치면 고체를 통한 보간을 허용하지 않는다.
      if(!preview&&ownerD&&mandatory.has(child.parent)) throw Error('벽과 격자 전이층 중첩');
      map.get(child.parent).children.push(child.key);
    }
    const extraTiles=[];
    for(const mask of masks) {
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
  const g=domain(null,parent.angle,d,{dims,offset,shiftD:parent.shiftD});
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

export function planTiles(root,parts,maxD,{focus,budget,planEpoch=0,ownerD,padding}) {
  if(root.D!==16||![16,32,64,128,256,512].includes(maxD)||maxD>128&&!ownerD)
    throw RangeError('다중 타일 소유 계획 누락');
  const levels=tileCandidates(root,parts,maxD,focus,ownerD,false,padding);
  // 기하 전처리용 사전 검사. 실제 호스트 및 GPU 할당은 multigrid에서 다시 제한한다.
  const hostPlanBytes=levels.reduce((sum,level)=>{
    const {a,b,tiles}=level;
    const logical=b.reduce((n,v,i)=>n*(v-a[i]+4),1);
    // 소유 계획은 고체·활성·숨김·덮임·예외·고스트 마스크와 교점·주소·링크 오프셋을 보존한다.
    // 두 층 고스트가 인접한 여러 타일에 속할 때 공유되는 주소를 한 번만 센다.
    const mapBytes=logical*(6+3*Uint32Array.BYTES_PER_ELEMENT);
    const directory=ownerD?tileDirectory(tiles):null;
    if(directory) level.slots=directory.slots;
    const host=directory?Math.min(92*logical,mapBytes+directory.bytes+92*directory.slots):92*logical;
    return sum+host;
  },92*root.size);
  if(hostPlanBytes>budget) throw Object.assign(Error('국소 격자 호스트 메모리 예산 초과 · 필요 '+hostPlanBytes+' B'),{code:'grid-budget'});
  Object.assign(root,{active:new Uint8Array(root.size).fill(1),hidden:new Uint8Array(root.size),
    activeCells:root.size,hostPlanBytes,planEpoch});
  const result=[root];
  for(const level of levels) {
    const g=patch(result.at(-1),level,planEpoch);
    if(ownerD) {
      g.plannedSlots=level.slots;
      if(g.plannedSlots!==g.ghosts.length+g.activeCells) throw Error('공유 고스트 주소 불일치');
    }
    result.push(g);
  }
  return result;
}
