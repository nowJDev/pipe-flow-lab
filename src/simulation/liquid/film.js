// CPU 승인 표본의 잔잔한 바닥 물만 수심 격자로 표시한다. 물리 상태는 원본 입자를 유지한다.
import {tray,deposit,sampleTray} from './tray.js';

export function filmPreview(s){
  const {d,n,time,filmScale:scale}=s;
  if(![2,4].includes(scale)||!n||s.action||s.pour||s.box||s.cups.some(c=>c.u||c.v||c.w||c.spin?.some(Boolean))){
    s.calmSince=null;
    return null;
  }
  const dx=d*scale,nx=Math.ceil(.56/dx),nz=Math.ceil(.36/dx);
  const candidates=[],cells=new Map(),impacts=new Set();
  for(let i=0;i<n;i++){
    const x=s.x[i]+.28,z=s.z[i]+.18;
    const cell=Math.floor(x/dx)+nx*Math.floor(z/dx);
    if(s.inv.place[i]===0&&s.y[i]<.04){impacts.add(cell);continue;}
    if(s.inv.place[i]!==3)continue;
    if(s.y[i]>.6*d||Math.abs(s.v[i])>.1*Math.sqrt(9.81*d)){
      impacts.add(cell);continue;
    }
    if(s.cups.some(c=>Math.hypot(s.x[i]-c.x,s.z[i]-c.z)<Math.max(.09,c.R||0)+dx*2))continue;
    cells.set(cell,(cells.get(cell)||0)+1);
    candidates.push({i,x,z,cell});
  }
  const times=new Map(),points=[],slots=[];
  for(const {i,x,z,cell} of candidates){
    const count=cells.get(cell),depth=d*count/(scale*scale);
    const r=Math.max(1,Math.ceil((10*depth/dx-1)/2));
    if(r>4||cell%nx<r||cell%nx+r>=nx)continue;
    let clear=true;
    for(let j=-r;j<=r&&clear;j++)for(let k=-r;k<=r;k++){
      const near=cell+j*nx+k;
      if(!cells.has(near)||impacts.has(near)||Math.abs(cells.get(near)-count)>scale){clear=false;break;}
    }
    if(!clear)continue;
    const id=s.id[i],since=s.calmSince?.get(id)??time;
    times.set(id,since);
    if(time-since<.2||Math.abs(s.v[i])>.1*Math.sqrt(9.81*depth))continue;
    points.push({id,x,z,u:s.u[i],v:s.v[i],w:s.w[i],depth,span:(2*r+1)*dx,calmSeconds:time-since,
      contact:true,continuous:true,clear});
    slots.push(i);
  }
  s.calmSince=times;
  if(!slots.length)return null;
  const layer=deposit(tray(nx,nz,d,scale),points);
  if(layer.absorbed.length!==slots.length)return null;
  return {...sampleTray(layer),slots};
}
