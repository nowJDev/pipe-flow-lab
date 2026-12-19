// 외향 반공간의 유체 셀에서 열 피벗 QR로 벽면 절편 가중치를 구한다.
function dot(a,b) {
  let value=0;
  for(let i=0;i<a.length;i++) value+=a[i]*b[i];
  return value;
}

function fit(points,order) {
  const n=points.length, one=points[0].length===1;
  const m=one?order+1:order===2?10:4;
  if(n<m) return null;
  const q=Array.from({length:m},()=>new Float64Array(n));
  const root=new Float64Array(n);
  for(let i=0;i<n;i++) {
    const p=points[i], [x,y,z]=p;
    const b=one?[1,x,x*x]:[1,x,y,z,x*x,y*y,z*z,x*y,y*z,z*x];
    root[i]=1/Math.sqrt(1+dot(p,p));
    for(let j=0;j<m;j++) q[j][i]=b[j]*root[i];
  }
  const norm=q.map(c=>Math.sqrt(dot(c,c)));
  if(norm.some(v=>!(v>0))) return null;
  const perm=q.map((_,j)=>j);
  const r=q.map(()=>new Float64Array(m));
  for(let j=0;j<m;j++) for(let i=0;i<n;i++) q[j][i]/=norm[j];
  let low=Infinity, high=0;
  for(let k=0;k<m;k++) {
    let best=-1, pivot=k;
    for(let j=k;j<m;j++) {
      const length=dot(q[j],q[j]);
      if(length>best) {best=length; pivot=j;}
    }
    [perm[k],perm[pivot]]=[perm[pivot],perm[k]];
    [q[k],q[pivot]]=[q[pivot],q[k]];
    for(let j=0;j<k;j++) [r[j][k],r[j][pivot]]=[r[j][pivot],r[j][k]];
    const d=r[k][k]=Math.sqrt(best);
    high=Math.max(high,d);
    low=Math.min(low,d);
    if(!(low/high>=1e-6)) return null;
    for(let i=0;i<n;i++) q[k][i]/=d;
    for(let j=k+1;j<m;j++) {
      const projection=r[k][j]=dot(q[k],q[j]);
      for(let i=0;i<n;i++) q[j][i]-=projection*q[k][i];
    }
  }
  // Rᵀz = Pᵀe₀ / ||A₀||. 절편 하나에만 필요한 선형 결합을 저장한다.
  const z=new Float64Array(m), weights=new Float64Array(n);
  for(let k=0;k<m;k++) {
    let rhs=perm[k]===0?1/norm[0]:0;
    for(let j=0;j<k;j++) rhs-=r[j][k]*z[j];
    z[k]=rhs/r[k][k];
    for(let i=0;i<n;i++) weights[i]+=z[k]*q[k][i]*root[i];
  }
  return {order,weights,diagonalRatio:low/high};
}

export function wallWeights(points) {
  if(!points.length) return null;
  return fit(points,2)??fit(points,1);
}

export function wallStencil({grid:g,packed},sample) {
  const {normal,pointD,partId}=sample;
  if(g.boundary?.hitsById?.[partId]===0) return null;
  const n=g.basis.local(...normal);
  const tangent=Math.abs(n[0])>.8?[n[1],-n[0],0]:[0,n[2],-n[1]];
  const length=Math.hypot(...tangent), [a,b,c]=tangent.map(v=>v/length);
  const other=[n[1]*c-n[2]*b,n[2]*a-n[0]*c,n[0]*b-n[1]*a];
  const origin=g.local(...pointD), [ix,iy,iz]=origin.map(Math.round);
  const points=[],indices=[],addresses=[];
  for(let k=iz-3;k<=iz+3;k++) for(let j=iy-3;j<=iy+3;j++) for(let i=ix-3;i<=ix+3;i++) {
    if(!g.inside(i,j,k)) continue;
    const t=g.index(i,j,k);
    if(g.solid[t] || g.hidden?.[t] || (g.active && !g.active[t])) continue;
    const x=i-origin[0],y=j-origin[1],z=k-origin[2];
    const distance=n[0]*x+n[1]*y+n[2]*z;
    if(distance<=1e-7 || x*x+y*y+z*z>3.2**2) continue;
    const address=packed?.map[t]??t;
    if(address<0 || g.boundary?.tree.blocked(pointD,g.world(i,j,k))) continue;
    points.push([a*x+b*y+c*z,other[0]*x+other[1]*y+other[2]*z,distance]);
    indices.push(t);
    addresses.push(address);
  }
  const result=wallWeights(points);
  return result && {...result,indices,addresses};
}
