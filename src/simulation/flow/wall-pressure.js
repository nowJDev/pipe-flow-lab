// 외향 반공간의 유체 셀에서 열 피벗 QR로 벽면 절편 가중치를 구한다.
// 복원 구의 전체 주소 공간과 두 읽기 슬롯·QR 임시 공간을 함께 제한한다.
export function planSupport({D=1,h,rNormal,rTangent=rNormal,budget=64*2**20}){
  if(![D,h,rNormal,rTangent].every(x=>Number.isFinite(x)&&x>0))throw RangeError('복원 반경 오류');
  const normalRadius=rNormal*D/h,tangentRadius=rTangent*D/h;
  const radius=Math.max(normalRadius,tangentRadius);
  if(radius>12.8)throw RangeError('복원 반경은 12.8셀 이내로 설정하세요.');
  const reach=Math.floor(radius+.5),width=2*reach+1,words=Math.ceil(width**3/32);
  const rowBytes=64+8*words+width**3*48;
  const batchSize=Math.min(1024,Math.floor(budget/rowBytes));
  if(!(batchSize>=1))throw RangeError('복원 반경 임시 공간 예산 초과');
  return {normalRadius,tangentRadius,radius,reach,width,words,rowBytes,batchSize,tileHalo:Math.ceil(reach/8)};
}

function dot(a,b) {
  let value=0;
  for(let i=0;i<a.length;i++) value+=a[i]*b[i];
  return value;
}

function triangularCondition(r) {
  let norm=0,inverse=0;
  const x=new Float64Array(r.length);
  for(let j=0;j<r.length;j++) {
    let sum=0,inv=0;
    for(let i=j;i>=0;i--) {
      sum+=Math.abs(r[i][j]);
      let b=Number(i===j);
      for(let k=i+1;k<=j;k++) b-=r[i][k]*x[k];
      x[i]=b/r[i][i];
      inv+=Math.abs(x[i]);
    }
    norm=Math.max(norm,sum);
    inverse=Math.max(inverse,inv);
  }
  return norm*inverse;
}

function fit(points,order,lambda) {
  const count=points.length,one=points[0].length===1;
  const extra=order===2&&lambda>0?(one?1:6):0,n=count+extra;
  const m=one?order+1:order===2?10:4;
  if(count<m) return null;
  const q=Array.from({length:m},()=>new Float64Array(n));
  const root=new Float64Array(n);
  for(let i=0;i<count;i++) {
    const p=points[i], [x,y,z]=p;
    const b=one?[1,x,x*x]:[1,x,y,z,x*x,y*y,z*z,x*y,y*z,z*x];
    root[i]=1/Math.sqrt(1+dot(p,p));
    for(let j=0;j<m;j++) q[j][i]=b[j]*root[i];
  }
  for(let i=0;i<extra;i++) q[m-extra+i][count+i]=Math.sqrt(lambda);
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
  const z=new Float64Array(m), weights=new Float64Array(count);
  for(let k=0;k<m;k++) {
    let rhs=perm[k]===0?1/norm[0]:0;
    for(let j=0;j<k;j++) rhs-=r[j][k]*z[j];
    z[k]=rhs/r[k][k];
    for(let i=0;i<count;i++) weights[i]+=z[k]*q[k][i]*root[i];
  }
  const gain=weights.reduce((sum,w)=>sum+Math.abs(w),0);
  const condition=triangularCondition(r);
  return Number.isFinite(condition+gain)?{order,weights,diagonalRatio:low/high,condition,gain}:null;
}

export function wallWeights(points,lambda=0) {
  if(!points.length) return null;
  const full=fit(points,2,0);
  if(full) return lambda?fit(points,2,lambda):full;
  return fit(points,1,0);
}

// 등식 잔차는 가중치가 상수항과 모든 적용 기저를 재현하는지 검사한다.
function reproduction(points,{weights,order},regularized) {
  const residual=new Float64Array(order===2&&!regularized?10:4);
  residual[0]=-1;
  for(let i=0;i<points.length;i++) {
    const [x,y,z]=points[i],v=[1,x,y,z,x*x,y*y,z*z,x*y,y*z,z*x];
    for(let k=0;k<residual.length;k++)residual[k]+=weights[i]*v[k];
  }
  return Math.max(...residual.map(Math.abs));
}

export function wallStencil(level,sample,options={},candidates,audit={}) {
  if(level.grid.boundary?.hitsById?.[sample.partId]===0) {
    audit.reason='no-wall';
    return null;
  }
  // GPU 후보의 주소는 최초 반경에만 유효하다. 확장 시 같은 벽 검사를 CPU로 다시 수행한다.
  const radii=options.expand&&options.support!=='physical'?[3.2,4,5]:[3.2];
  let linear=null;
  for(const radius of radii) {
    const st=stencil(level,sample,options,radius===3.2?candidates:null,radius,audit);
    if(!st)continue;
    if(!options.expand||st.order===2)return st;
    linear??=st;
  }
  return linear;
}

function stencil({grid:g,packed},sample,options,candidates,cellRadius,audit) {
  const {normal,pointD,partId}=sample;
  let blocked=0,opposite=0;
  const n=g.basis.local(...normal);
  const min=Math.min(...n.map(Math.abs));
  const tangent=Math.abs(n[0])===min?[0,n[2],-n[1]]:
    Math.abs(n[1])===min?[-n[2],0,n[0]]:[n[1],-n[0],0];
  const length=Math.hypot(...tangent), [a,b,c]=tangent.map(v=>v/length);
  const other=[n[1]*c-n[2]*b,n[2]*a-n[0]*c,n[0]*b-n[1]*a];
  const origin=g.local(...pointD), [ix,iy,iz]=origin.map(Math.round);
  const points=[],indices=[],addresses=[];
  const physical=options.support==='physical';
  const {normalRadius,tangentRadius,radius,reach,width}=physical?
    planSupport({h:1/g.D,rNormal:options.radiusOverD,rTangent:options.tangentOverD}):
    planSupport({h:1,rNormal:cellRadius});
  audit.radiusCells=radius;
  const scale=physical||options.normalized?normalRadius:1;
  const tangentScale=physical?tangentRadius:scale;
  const stretch=options.frame==='curvature'?1+(sample.curvature??0)*radius/g.D:1;
  for(let t0=0;t0<(candidates?.length??width**3);t0++) {
    const u=candidates?candidates[t0]:t0;
    const i=ix-reach+u%width,j=iy-reach+Math.floor(u/width)%width,k=iz-reach+Math.floor(u/(width*width));
    if(!g.inside(i,j,k)) continue;
    const t=g.index(i,j,k);
    if(g.solid[t] || g.hidden?.[t] || (g.active && !g.active[t])) continue;
    const x=i-origin[0],y=j-origin[1],z=k-origin[2];
    const distance=n[0]*x+n[1]*y+n[2]*z;
    if(x*x+y*y+z*z>radius**2) continue;
    if(distance<=1e-7){opposite++;continue;}
    const t1=a*x+b*y+c*z,t2=other[0]*x+other[1]*y+other[2]*z;
    if((stretch>1||normalRadius!==tangentRadius)&&
       (t1*t1+t2*t2)*(stretch/tangentRadius)**2+(distance/normalRadius)**2>1) continue;
    const address=packed?.map[t]??t;
    if(address<0) continue;
    if(g.boundary?.tree.blocked(pointD,g.world(i,j,k))) {blocked++;continue;}
    points.push([t1/tangentScale,t2/tangentScale,distance/scale]);
    indices.push(t);
    addresses.push(address);
  }
  let result=wallWeights(points,options.regularization);
  // 희소 통로의 불안정한 절편은 같은 표본을 유지하며 저차식으로 재검사한다.
  if(result?.order===2&&(result.condition>=500||result.gain>=10)){
    const linear=fit(points,1,0);
    if(linear&&linear.condition<500&&linear.gain<10)result=linear;
  }
  if(!result) {
    audit.reason=points.length>=4?'rank':blocked?'blocked':!points.length&&opposite?'opposite':'stencil';
    return null;
  }
  const residual=reproduction(points,result,options.regularization);
  if(!Number.isFinite(residual)||residual>1e-5||
    options.expand&&(result.condition>=500||result.gain>=10)) {
    audit.reason='unstable';
    return null;
  }
  return {...result,indices,addresses,residual,expanded:cellRadius>3.2,radiusOverD:radius/g.D,
    points:options.wallBackend==='gpu'&&!options.regularization?points:undefined};
}
