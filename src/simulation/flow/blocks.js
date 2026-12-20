// 직육면체 또는 타일 집합으로 국소 격자를 계획하고 물리 위치의 소유 레벨을 찾는다.
import { domain } from './domain.js';
import { planTiles } from './block-plan.js';

export const substeps = grid => grid.D/16;

export function levelsAt(blocks,point) {
  for(let i=blocks.length-1;i>0;i--) {
    const g=blocks[i];
    const p=g.local(...point);
    if(p.every((v,j)=>v>=1.5 && v<1.5+2*g.extent[j]) && (!g.tiles||g.active[g.index(...p.map(Math.round))])) return g;
  }
  return blocks[0];
}

function patch(parent,origin,extent) {
  const dims=extent.map(n=>2*n+4);
  const offset=origin.map((v,i)=>2*(parent.offset[i]+v)-2);
  const g=domain(null,parent.angle,2*parent.D,{dims,offset,shiftD:parent.shiftD});
  const ghosts=[], faces=[], covered=[];
  g.active=new Uint8Array(g.size);
  for(let z=0;z<g.nz;z++) for(let y=0;y<g.ny;y++) for(let x=0;x<g.nx;x++){
    const k=g.index(x,y,z);
    if(x<2||x>=g.nx-2||y<2||y>=g.ny-2||z<2||z>=g.nz-2) ghosts.push(k);
    else g.active[k]=1;
  }
  g.activeCells=g.size-ghosts.length;
  const ps=[1,parent.nx,parent.nx*parent.ny], cs=[1,g.nx,g.nx*g.ny];
  for(let z=0;z<extent[2];z++) for(let y=0;y<extent[1];y++) for(let x=0;x<extent[0];x++){
    const c=[x,y,z];
    const k=parent.index(x+origin[0],y+origin[1],z+origin[2]);
    const fine=g.index(2+2*x,2+2*y,2+2*z);
    if(!parent.active[k]) throw Error('인접 격자 영역 중첩');
    parent.active[k]=0;
    parent.activeCells--;
    // 예측과 보간에 쓰이는 두 층만 되돌린다. 안쪽은 자식 격자가 소유한다.
    if(c.some((v,i)=>v<2 || v>=extent[i]-2)) covered.push(k,fine);
    if(c.every((v,i)=>v>0 && v<extent[i]-1)) parent.hidden[k]=1;
    for(let i=0;i<3;i++) {
      if(c[i]===0) faces.push(k-ps[i],fine-cs[i],i,1);
      if(c[i]===extent[i]-1) faces.push(k+ps[i],fine+2*cs[i],i,-1);
    }
  }
  return Object.assign(g,{origin,extent,hidden:new Uint8Array(g.size),
    ghosts:Uint32Array.from(ghosts), faces:Int32Array.from(faces), covered:Uint32Array.from(covered)});
}

export function planBlocks(root,parts,maxD,{budget=768*2**20,focus,blockMode='box',planEpoch,padding=5}={}) {
  if(root.D!==16||![16,32,64,128,256].includes(maxD)) throw new RangeError('국소 격자 단계 오류');
  if(blockMode==='tiles') return planTiles(root,parts,maxD,{budget,focus,planEpoch,padding});
  if(blockMode!=='box') throw new RangeError('블록 배치 방식 오류');
  const lo=[Infinity,Infinity,Infinity], hi=lo.map(v=>-v);
  // 항상 선택 부품 전체의 합집합을 쓴다. 같은 풍향의 비교 실험에서 배치가 유지된다.
  for(const {geometry} of parts) {
    const p=geometry.attributes.position;
    for(let i=0;i<p.count;i++) {
      root.basis.local(p.getX(i),p.getY(i),p.getZ(i)).forEach((v,j)=>{
        lo[j]=Math.min(lo[j],v-root.shiftD);
        hi[j]=Math.max(hi[j],v-root.shiftD);
      });
    }
  }
  if(!parts.length) {lo.fill(-.125);hi.fill(.125);}
  const boxes=[];
  for(let d=maxD;d>16;d/=2) {
    // 벽 뒤쪽 이웃·표면 표본·다음 레벨 복사 영역이 닿지 않도록 여유를 둔다.
    const a=lo.map(v=>Math.floor((v*d-padding)/2)*2);
    const b=hi.map((v,i)=>a[i]+Math.ceil((v*d+padding-a[i]+(i===0 && d===maxD ? d*.08:0))/8)*8);
    // 부품을 켜고 끈 대조 쌍은 두 예비 마스크의 합집합을 먼저 구한 뒤 한 번만 정렬한다.
    const masks=(Array.isArray(focus)?focus:[focus]).filter(m=>m?.d===d && m.selected);
    if(masks.length) for(let i=0;i<3;i++) {
      a[i]=Math.min(a[i],...masks.map(m=>m.lo[i]));
      b[i]=a[i]+8*Math.ceil((Math.max(b[i],...masks.map(m=>m.hi[i]))-a[i])/8);
    }
    boxes.unshift({d,a,b});
    a.forEach((v,i)=>{lo[i]=v/d;hi[i]=b[i]/d;});
  }
  // 교점 목록을 만들기 전에 호스트 지도와 작업 배열의 임시 할당도 제한한다.
  const hostSlots=boxes.reduce((sum,{a,b})=>sum+b.reduce((n,x,i)=>n*(x-a[i]+4),1),root.size);
  if(92*hostSlots>budget) throw Error('국소 격자 호스트 메모리 예산 초과');
  root.active=new Uint8Array(root.size).fill(1);
  root.hidden=new Uint8Array(root.size);
  root.activeCells=root.size;
  const grids=[root];
  for(const {a,b} of boxes) {
    const p=grids.at(-1);
    const origin=a.map((v,i)=>v/2+2*p.D-p.offset[i]);
    const extent=b.map((v,i)=>(v-a[i])/2);
    if(origin.some((v,i)=>v<4 || v+extent[i]>[p.nx,p.ny,p.nz][i]-4))
      throw Error('격자 경계 여유 부족');
    grids.push(patch(p,origin,extent));
  }
  return grids;
}
