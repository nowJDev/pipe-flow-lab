// 8³ 타일의 사용하지 않는 슬롯을 제거하고 격자 교환·벽 힘의 주소를 다시 매긴다.
import { directions, planLinks } from './lbm.js';
import { loadPlan } from './loads.js';

const skip=0xffffffff, reflected=0x80000000;

// 레벨 사이의 두 층 고스트는 공유하며 같은 레벨의 타일은 직접 이웃 슬롯을 참조한다.
function tileMap(g,child,sparse,block) {
  const {nx,ny,nz,solid,hidden,index,size}=g;
  const map=new Int32Array(size).fill(-1);
  for(const k of g.ghosts) map[k]=k;
  if(child) for(let j=0;j<child.covered.length;j+=2) {
    const k=child.covered[j];
    map[k]=k;
  }
  const tiles=[];
  let next=0;
  function add(x,y,z) {
    let count=0;
    for(let iz=z;iz<z+8;iz++) for(let iy=y;iy<y+8;iy++) for(let ix=x;ix<x+8;ix++) {
      const k=index(ix,iy,iz);
      if(!sparse||(!solid[k]&&!hidden[k])) map[k]=k;
      if(block&&map[k]!==-1) map[k]=next++;
      if(map[k]!==-1) count++;
    }
    if(count) tiles.push({origin:[x,y,z],count});
  }
  if(g.tiles) for(const tile of g.tiles) add(...tile.origin);
  else for(let z=2;z<nz-2;z+=8) for(let y=2;y<ny-2;y+=8) for(let x=2;x<nx-2;x+=8) add(x,y,z);
  if(block) {
    for(const k of g.ghosts) map[k]=next++;
    return {map,tiles,slots:next};
  }
  // 연속 주소는 유지하고 사용 중인 꼬리 부분만 빈 슬롯으로 옮긴다.
  const slots=map.reduce((n,v)=>n+Number(v>=0),0);
  let free=0;
  for(let k=slots;k<size;k++) if(map[k]!==-1) {
    while(map[free]!==-1) free++;
    map[k]=free++;
  }
  return {map,tiles,slots};
}

export function packLocal(g,child,config) {
  if(!g.ghosts) return g;
  const offsets=g.boundary?.offsets;
  if(offsets) for(let k=0;k<g.size;k++) {
    if(offsets[k]!==offsets[k+1]&&!g.active[k]) throw Error('벽 링크 필수 영역 누락');
  }
  const block=config.layout==='block';
  const {map,tiles,slots}=tileMap(g,child,!g.tiles||config.sparse,block);
  if(slots===g.size&&!block) return g;
  const n=g.size;
  const {links:dense}=planLinks(g,true,true);
  const temporaryBytes=dense.byteLength+2*n;
  const delta=directions.map(([x,y,z])=>x+g.nx*(y+g.ny*z));
  const step=block?directions.map(([x,y,z])=>x+8*y+64*z):delta;
  const special=new Uint8Array(n);
  let rows=0;
  const ghosts=new Uint8Array(n);
  for(const k of g.ghosts) ghosts[k]=1;
  for(let k=0;k<n;k++) {
    if(map[k]<0 || g.solid[k] || g.hidden[k] || ghosts[k]) continue;
    if(dense[k] || delta.some((s,j)=>map[k-s]!==map[k]-step[j] || block&&((map[k-s]^map[k])>>>9)!==0)) {
      special[k]=1;
      rows++;
    }
  }
  const links=new Uint32Array(slots+rows*19+3*(g.boundary?.q.length??0)).fill(skip);
  const active=new Uint8Array(slots);
  let pos=slots,wall=slots+rows*19;
  function address(a) {
    const cell=map[a%n];
    if(cell<0) throw Error('희소 격자 필수 이웃 누락');
    const j=Math.floor(a/n);
    if(!block) return j*slots+cell;
    const base=cell&~511;
    return 19*base+j*Math.min(512,slots-base)+(cell-base);
  }
  for(let k=0;k<n;k++) {
    const p=map[k];
    if(p<0 || g.solid[k] || g.hidden[k] || ghosts[k]) continue;
    active[p]=g.active[k];
    links[p]=special[k]?pos:0;
    if(!special[k]) continue;
    for(let j=0;j<19;j++) {
      const src=dense[k]?dense[dense[k]+j]:k-delta[j]+j*n;
      if(src<reflected) links[pos++]=address(src);
      else {
        const t=src-reflected;
        links[pos++]=reflected+wall;
        links[wall++]=address(dense[t]);
        links[wall++]=address(dense[t+1]);
        links[wall++]=dense[t+2];
      }
    }
  }
  if(wall!==links.length||pos!==slots+rows*19) throw Error('희소 격자 벽 링크 불일치');
  let loadData;
  if(g.boundary && config.conditions?.requestLoads && !config.loadError) {
    loadData=loadPlan(g,config.conditions.reference.originD,true).data;
    const ids=new Uint32Array(loadData.buffer);
    for(let j=0;j<ids.length;j+=9) {
      ids[j]=address(ids[j]);
      ids[j+1]=address(ids[j+1]);
    }
  }
  return {...g,size:slots,active,hidden:undefined,
    packed:{links,ends:[],loadData,map,tiles,block,temporaryBytes,logical:g,denseLinks:dense.byteLength,remaps:child?2:1}};
}

export function compressedBytes(g) {
  if(!g.packed) return 0;
  const p=g.packed;
  const partial=n=>16*Math.ceil(n/128);
  return (g.size-p.logical.size)*(2*76+3*16+4)+partial(g.size)-partial(p.logical.size)
    +p.links.byteLength-p.denseLinks+p.map.byteLength*p.remaps;
}

// 표면·유선 계산은 CPU의 원래 논리 좌표에서 수행한다. 표시를 요청한 시각에만 펼친다.
export function logicalView(level) {
  const p=level.grid.packed;
  if(!p) return level;
  const grid=p.logical,rho=new Float32Array(grid.size).fill(1),velocity=new Float32Array(grid.size*3);
  const deltaRho=level.deltaRho?new Float32Array(grid.size):undefined;
  const read=async(inspect,display,staging)=>{
    const result=await level.read(inspect,display,staging);
    if(display) for(let k=0;k<grid.size;k++) {
      const i=p.map[k];
      if(i<0) continue;
      rho[k]=level.rho[i];
      if(deltaRho) deltaRho[k]=level.deltaRho[i];
      for(let j=0;j<3;j++) velocity[3*k+j]=level.velocity[3*i+j];
    }
    return result;
  };
  return {...level,grid,rho,deltaRho,velocity,read,packed:p,packedSize:level.grid.size};
}
