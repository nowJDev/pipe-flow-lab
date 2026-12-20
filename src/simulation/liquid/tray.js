// 수평 받침대의 얕은 물 실험을 승인 상태의 사본에서 적분한다. 길이는 m, 시간은 s다.
const g=9.81;
export function tray(nx,nz,d,scale){
  if(![nx,nz].every(v=>Number.isSafeInteger(v)&&v>0)||nx*nz>1e6||
    !(d>0&&Number.isFinite(d)&&[2,4].includes(scale)))throw RangeError('받침대 격자 설정 오류');
  return {nx,nz,d,dx:d*scale,cells:new Float64Array(3*nx*nz),time:0,
    drainedMl:0,verticalImpulse:0,dragJoules:0,retired:new Set(),absorbed:[],emitted:[],revision:0};
}
function candidate(grid){
  return {...grid,cells:grid.cells.slice(),revision:grid.revision+1,absorbed:[],emitted:[]};
}
export function sampleTray({nx,nz,dx,cells,revision}){
  const depth=new Float32Array(nx*nz);
  let total=0,wet=0;
  for(let i=0;i<depth.length;i++){
    const h=cells[3*i];
    if(!(h>=0&&Number.isFinite(h+cells[3*i+1]+cells[3*i+2])))throw RangeError('수심 또는 유량 오류');
    depth[i]=h;
    total+=h;
    if(h>0)wet++;
  }
  return {nx,nz,dx,depth,revision,ml:total*dx*dx*1e6,area:wet*dx*dx};
}
export function drainTray(grid){
  const next=candidate(grid);
  next.drainedMl+=sampleTray(grid).ml;
  next.cells.fill(0);
  return next;
}

// 수평 운동량에만 작용하는 선형 마찰을 해석적으로 적분한다. 강도 단위는 1/s다.
export function applyDrag(grid,seconds,strength){
  if(!(seconds>=0&&strength>=0&&Number.isFinite(seconds+strength)))throw RangeError('마찰 설정 오류');
  sampleTray(grid);
  const next=candidate(grid),{cells,dx}=next,factor=Math.exp(-seconds*strength);
  for(let k=0;k<cells.length;k+=3){
    if(cells[k]<=1e-12)continue;
    const energy=500*dx**2*(cells[k+1]**2+cells[k+2]**2)/cells[k];
    next.dragJoules+=energy*(1-factor**2);
    cells[k+1]*=factor;
    cells[k+2]*=factor;
  }
  return next;
}

function checkVolume(next,expected){
  const measured=sampleTray(next).ml;
  if(!(Math.abs(measured-expected)<=Math.max(1e-10,Math.abs(expected)*1e-9)))
    throw Error('받침대 교환 물수지 불일치');
  return next;
}

// 외부에서 수막 연결, 바닥 접촉과 한 단계 뒤의 이동 벽을 확인한 물만 전환한다.
export function deposit(grid,points){
  const next=candidate(grid),{nx,nz,d,dx,cells}=next;
  next.retired=new Set(grid.retired);
  for(const p of points){
    if(!p.contact||!p.continuous||!p.clear||!(p.calmSeconds>=.2&&p.depth>0&&p.span>0&&
      p.depth/p.span<=.1&&Math.abs(p.v)<=.1*Math.sqrt(g*p.depth)))continue;
    if(!Number.isSafeInteger(p.id)||!Number.isFinite(p.x+p.z+p.u+p.w+p.depth+p.span))throw Error('전환 입자 오류');
    if(next.retired.has(p.id))throw Error('중복 입자 전환');
    if(p.x<0||p.z<0||p.x>=nx*dx||p.z>=nz*dx)continue;
    const x=p.x/dx-.5,z=p.z/dx-.5;
    const weights=[];
    let sum=0;
    for(const i of [Math.floor(x),Math.floor(x)+1])for(const j of [Math.floor(z),Math.floor(z)+1]){
      if(i<0||j<0||i>=nx||j>=nz)continue;
      const weight=(1-Math.abs(i-x))*(1-Math.abs(j-z));
      weights.push([3*(i+j*nx),weight]);
      sum+=weight;
    }
    for(const [k,weight] of weights){
      const h=d**3*weight/(dx*dx*sum);
      cells[k]+=h;cells[k+1]+=h*p.u;cells[k+2]+=h*p.w;
    }
    next.verticalImpulse+=1000*p.v*d**3;
    next.retired.add(p.id);
    next.absorbed.push(p.id);
  }
  return checkVolume(next,sampleTray(grid).ml+next.absorbed.length*d**3*1e6);
}

// 충격 셀과 한 칸 완충 영역을 동시에 복원한다. 입자 ID는 호출자가 승인할 때 새로 부여한다.
export function wake(grid,{cell,slots,clear}){
  const next=candidate(grid),{nx,nz,d,dx,cells}=next;
  if(!Number.isInteger(cell)||cell<0||cell>=nx*nz||!Number.isInteger(slots)||slots<0)
    throw RangeError('복귀 범위 오류');
  const layers=dx/d,unit=d**3/(dx*dx);
  const x=cell%nx,z=Math.floor(cell/nx),requests=[];
  let total=0;
  for(let i=Math.max(0,x-1);i<=Math.min(nx-1,x+1);i++)for(let j=Math.max(0,z-1);j<=Math.min(nz-1,z+1);j++){
    const k=3*(i+nx*j),h=cells[k],count=Math.floor(h/unit);
    if(count){requests.push({i,j,k,h,count});total+=count;}
  }
  if(total>slots)throw Error('복귀 입자 슬롯 부족');
  for(const {i,j,k,h,count} of requests){
    const u=cells[k+1]/h,w=cells[k+2]/h;
    for(let a=0;a<count;a++){
      const point={x:i*dx+(a%layers+.5)*d,y:(Math.floor(a/layers**2)+.5)*d,
        z:j*dx+(Math.floor(a/layers)%layers+.5)*d,u,v:0,w};
      if(!clear(point,d))throw Error('복귀 공간 부족');
      next.emitted.push(point);
    }
    const left=h-unit*count;
    cells[k]=left;cells[k+1]=left*u;cells[k+2]=left*w;
  }
  return checkVolume(next,sampleTray(grid).ml-next.emitted.length*d**3*1e6);
}

const velocity=(h,q)=>h>1e-12?q/h:0;
export function waveRate({cells,dx}){
  let x=0,z=0;
  for(let i=0;i<cells.length;i+=3){
    const h=cells[i],wave=Math.sqrt(g*h);
    x=Math.max(x,Math.abs(velocity(h,cells[i+1]))+wave);
    z=Math.max(z,Math.abs(velocity(h,cells[i+2]))+wave);
  }
  return (x+z)/dx;
}

// 면마다 한 번만 계산해 양쪽에 반대 부호로 사용한다. 외곽에서는 법선 운동량을 반사한다.
function substep(grid,dt){
  const {nx,nz,cells:c,dx}=grid;
  const faces=[],out=new Float64Array(nx*nz),ratio=dt/dx;
  function face(a,b,axis){
    const i=3*(a<0?b:a),j=3*(b<0?a:b),h=c[i],H=c[j];
    if(!h&&!H)return;
    const u=c[i+axis]*(a<0?-1:1),U=c[j+axis]*(b<0?-1:1);
    const v=c[i+3-axis],V=c[j+3-axis];
    const l=velocity(h,u),r=velocity(H,U);
    const speed=Math.max(Math.abs(l)+Math.sqrt(g*h),Math.abs(r)+Math.sqrt(g*H));
    const mass=(u+U-speed*(H-h))*.5*ratio;
    const normal=(u*l+U*r+g*.5*(h*h+H*H)-speed*(U-u))*.5*ratio;
    const side=(v*l+V*r-speed*(V-v))*.5*ratio;
    if(mass>0)out[a]+=mass;
    if(mass<0)out[b]-=mass;
    faces.push([a,b,mass,axis===1?normal:side,axis===1?side:normal]);
  }
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const k=i+j*nx;
    if(!i)face(-1,k,1);
    if(!j)face(-1,k,2);
    face(k,i+1<nx?k+1:-1,1);
    face(k,j+1<nz?k+nx:-1,2);
  }
  const result=c.slice();
  for(const [a,b,h,u,w] of faces){
    const donor=h>0?a:b;
    const factor=h&&out[donor]>c[3*donor]?c[3*donor]/out[donor]:1;
    if(a>=0){result[a*3]-=factor*h;result[a*3+1]-=factor*u;result[a*3+2]-=factor*w;}
    if(b>=0){result[b*3]+=factor*h;result[b*3+1]+=factor*u;result[b*3+2]+=factor*w;}
  }
  for(let k=0;k<result.length;k+=3)
    if(result[k]<0||!Number.isFinite(result[k]+result[k+1]+result[k+2]))return null;
  return result;
}

export function advanceTray(grid,seconds){
  if(!Number.isFinite(seconds)||seconds<0)throw RangeError('받침대 시간 간격 오류');
  const initial=sampleTray(grid).ml;
  const next=candidate(grid);
  next.steps=next.peakCfl=0;
  let left=seconds;
  while(left>0){
    const rate=waveRate(next);
    if(!rate)break;
    let dt=Math.min(left,.4/rate),cells;
    for(let retry=0;retry<=6;retry++,dt/=2){
      cells=substep(next,dt);
      if(cells)break;
    }
    if(!cells||left-dt===left||++next.steps>100000)throw RangeError('받침대 안정 계산 실패');
    next.peakCfl=Math.max(next.peakCfl,dt*rate);
    next.cells=cells;
    left-=dt;
  }
  next.time+=seconds;
  return checkVolume(next,initial);
}
