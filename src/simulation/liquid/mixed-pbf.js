// 5 mm와 2.5 mm 두 입자 군의 커널을 대칭화하고 압력·점성 충격량을 보존한다.
import {kernel,pairs} from './neighbors.js';
import {project,sweep} from './boundaries.js';
import {save,finish} from './particles.js';
import {contactVelocity,correctionDecision} from './pbf.js';
import {guideFriction} from './guide.js';

const fine=.0025;
// 같은 간격 쌍은 기존 공간 격자를 사용하고 두 간격의 접합부만 10 mm로 탐색한다.
function crossPairs(a,b){
  const cells=a.interfaceCells??=new Map();
  cells.clear();
  const head=a.interfaceNext??=new Int32Array(a.capacity);
  const key=(x,y,z)=>Math.floor(x*100)*1048576+Math.floor(y*100)*1024+Math.floor(z*100);
  const list=a.interfacePairs??={a:[],b:[],count:0};
  list.count=0;
  for(let i=0;i<a.n;i++){
    const k=key(a.x[i],a.y[i],a.z[i]);
    head[i]=cells.get(k)??-1;
    cells.set(k,i);
  }
  for(let j=0;j<b.n;j++){
    const x=b.x[j],y=b.y[j],z=b.z[j],k=key(x,y,z);
    for(let p=-1;p<=1;p++)for(let q=-1;q<=1;q++)for(let r=-1;r<=1;r++){
      for(let i=cells.get(k+p*1048576+q*1024+r)??-1;i>=0;i=head[i]){
        if((a.x[i]-x)**2+(a.y[i]-y)**2+(a.z[i]-z)**2>=4*a.d*a.d)continue;
        const start=[a.x[i],a.y[i],a.z[i]],end=[x,y,z];
        if(a.cups.some(c=>sweep(c,start,end)))continue;
        const slot=list.count++;
        list.a[slot]=i;list.b[slot]=j;
      }
    }
  }
  return list;
}
export function interactions(a,b){
  const groups=[];
  if(a.n)groups.push([a,a,pairs(a)]);
  if(b.n)groups.push([b,b,pairs(b)]);
  if(a.n&&b.n)groups.push([a,b,crossPairs(a,b)]);
  return groups;
}
// 계산 단위는 작은 입자 한 개의 질량과 간격이다. 벽 항은 입자 자체의 간격으로 미분한다.
function density(levels,groups){
  let peak=0;
  for(const a of levels){
    for(let i=0;i<a.n;i++){
      const q=a.solid[i],grad=-2*q*fine/a.d;
      a.rho[i]=kernel+q;
      a.gx[i]=grad*a.nx[i];a.gy[i]=grad*a.ny[i];a.gz[i]=grad*a.nz[i];
      a.diag[i]=0;
    }
  }
  for(const [a,b,list] of groups){
    const ma=a.units,mb=b.units,da=.25*(fine/a.d)**2,db=.25*(fine/b.d)**2;
    for(let k=0;k<list.count;k++){
      const i=list.a[k],j=list.b[k];
      const x=(a.x[i]-b.x[j])/fine,y=(a.y[i]-b.y[j])/fine,z=(a.z[i]-b.z[j])/fine;
      const r2=x*x+y*y+z*z;
      const qa=Math.max(0,1-da*r2),qb=Math.max(0,1-db*r2);
      const w=.5*kernel*(qa**3/ma+qb**3/mb);
      const g=-3*kernel*(da*qa*qa/ma+db*qb*qb/mb);
      a.rho[i]+=mb*w;b.rho[j]+=ma*w;
      a.gx[i]+=mb*g*x;a.gy[i]+=mb*g*y;a.gz[i]+=mb*g*z;
      b.gx[j]-=ma*g*x;b.gy[j]-=ma*g*y;b.gz[j]-=ma*g*z;
      a.diag[i]+=mb*g*g*r2;b.diag[j]+=ma*g*g*r2;
    }
  }
  for(const a of levels){
    const mass=a.units,eps=.03*(fine/a.d)**2/mass;
    for(let i=0;i<a.n;i++){
      const err=Math.max(0,a.rho[i]-1);
      peak=Math.max(peak,err);
      const diag=a.diag[i]+(a.gx[i]**2+a.gy[i]**2+a.gz[i]**2)/mass;
      a.lambda[i]=-err/(diag+eps);
    }
  }
  return peak;
}
function exchange(levels,groups,smooth){
  const velocity=smooth!=null;
  for(const a of levels)for(let i=0;i<a.n;i++){
    const scale=velocity?0:-2*a.lambda[i]*a.solid[i]*fine/a.d/a.units;
    a.dx[i]=scale*a.nx[i];a.dy[i]=scale*a.ny[i];a.dz[i]=scale*a.nz[i];
  }
  for(const [a,b,list] of groups){
    const ma=a.units,mb=b.units,da=.25*(fine/a.d)**2,db=.25*(fine/b.d)**2;
    for(let k=0;k<list.count;k++){
      const i=list.a[k],j=list.b[k];
      const x=(a.x[i]-b.x[j])/fine,y=(a.y[i]-b.y[j])/fine,z=(a.z[i]-b.z[j])/fine;
      const r2=x*x+y*y+z*z;
      const qa=Math.max(0,1-da*r2),qb=Math.max(0,1-db*r2);
      const f=velocity?smooth*.5*kernel*(qa**3*mb+qb**3*ma):
        -3*kernel*(da*qa*qa/ma+db*qb*qb/mb)*(a.lambda[i]*mb+b.lambda[j]*ma);
      const u=f*(velocity?b.u[j]-a.u[i]:x),v=f*(velocity?b.v[j]-a.v[i]:y),w=f*(velocity?b.w[j]-a.w[i]:z);
      // 자유면의 밀도 제약이 비활성일 때에도 같은 위치로 뭉친 물방울을 분리한다.
      if(!velocity&&r2>1e-16){
        const reserved=a.marked?.[i]||b.marked?.[j];
        // 분할 예정 부모가 있으면 자식 외접 반경만큼 여유를 확보한다.
        const length=Math.sqrt(r2),minimum=reserved?(a===b?2.19:1.77):.96*(a.d+b.d)/(2*fine);
        if(length<minimum){
          const repel=.36*(minimum/length-1)*ma*mb/(ma+mb);
          a.dx[i]+=x*repel/ma;a.dy[i]+=y*repel/ma;a.dz[i]+=z*repel/ma;
          b.dx[j]-=x*repel/mb;b.dy[j]-=y*repel/mb;b.dz[j]-=z*repel/mb;
        }
      }
      a.dx[i]+=u/ma;a.dy[i]+=v/ma;a.dz[i]+=w/ma;
      b.dx[j]-=u/mb;b.dy[j]-=v/mb;b.dz[j]-=w/mb;
    }
  }
}
export function* mixedPasses(s,dt,probe){
  const {levels}=s;
  for(const a of levels){
    save(a);
    for(let i=0;i<a.n;i++){
      a.v[i]-=s.g*dt;
      a.x[i]+=dt*a.u[i];a.y[i]+=dt*a.v[i];a.z[i]+=dt*a.w[i];
    }
    if(a.n)project(a,true);
  }
  let groups,shift=0,previous=Infinity;
  for(let pass=0;pass<=16;pass++){
    groups=interactions(...levels);
    const gpu=probe&&(levels[0].n||levels[1].n);
    const summary=gpu?yield probe.pressure(levels,groups,dt,s.smooth??.18):null;
    const peak=gpu?summary.peak:density(levels,groups);
    if(gpu)s.mixedStats.gpuPressure++;
    if(!Number.isFinite(peak))throw Error('혼합 PBF 비유한 밀도');
    const decision=correctionDecision(pass,peak,shift,!!(s.pour||s.action),previous);
    if(decision==='accept'){
      s.correction={iterations:pass,max:peak,shift};
      if(gpu)for(const a of levels)for(let i=0;i<a.n;i++){
        a.dx[i]=a.gx[i];a.dy[i]=a.gy[i];a.dz[i]=a.gz[i];
      }
      break;
    }
    if(pass===16)throw Object.assign(Error('혼합 PBF 보정 한도 초과'),{retry:true});
    if(pass>=4)previous=Math.max(peak/.02,shift/.05);
    if(!gpu)exchange(levels,groups);
    // 양쪽에 동일한 제한을 적용해 입자 크기가 달라도 내부 충격량 합이 0이 되게 한다.
    let max2=gpu?summary.maxShift2:0;
    if(!gpu)for(const a of levels)for(let i=0;i<a.n;i++){
      max2=Math.max(max2,(a.dx[i]**2+a.dy[i]**2+a.dz[i]**2)*(fine/a.d)**2);
    }
    const factor=fine*Math.min(.72,.23/Math.sqrt(max2+1e-12));
    shift=0;
    for(const a of levels)if(a.n){
      for(let i=0;i<a.n;i++){
        a.gx[i]=a.x[i];a.gy[i]=a.y[i];a.gz[i]=a.z[i];
        a.x[i]+=factor*a.dx[i];a.y[i]+=factor*a.dy[i];a.z[i]+=factor*a.dz[i];
      }
      project(a,true);
      for(let i=0;i<a.n;i++){
        const sq=(a.x[i]-a.gx[i])**2+(a.y[i]-a.gy[i])**2+(a.z[i]-a.gz[i])**2;
        shift=Math.max(shift,sq/(a.d*a.d));
      }
    }
    shift=Math.sqrt(shift);
  }
  for(const a of levels)for(let i=0;i<a.n;i++){
    a.u[i]=(a.x[i]-a.oldX[i])/dt;
    a.v[i]=(a.y[i]-a.oldY[i])/dt;
    a.w[i]=(a.z[i]-a.oldZ[i])/dt;
  }
  if(!probe)exchange(levels,groups,s.smooth??.18);
  for(const a of levels){
    for(let i=0;i<a.n;i++){
      a.u[i]+=a.dx[i];a.v[i]+=a.dy[i];a.w[i]+=a.dz[i];
    }
    contactVelocity(a);
    guideFriction(a,dt);
    finish(a,dt);
  }
}
