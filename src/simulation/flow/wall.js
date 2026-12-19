// 격자 이동과 벽 하중에 동일한 보간 주소와 계수를 제공한다.
export function stencil(q,out,behind,far,opposite,rule) {
  if(!(q>0 && q<=1)) throw Error('벽 교점 거리 오류');
  if(rule==='half') return [out,out,1];
  if(rule==='quadratic' && q<.5 && behind!=null && far!=null){
    const t=1-2*q;
    return [out,behind,(1-t)*(2-t)/2,far,-t*(1-t)/2];
  }
  const result=[out,q<.5?behind??out:opposite,q<.5?2*q:.5/q];
  if(rule==='quadratic') result.push(out,0);
  return result;
}

export function wallLink(grid,k,i,reverse,dir,q,addr,counts) {
  const {nx,ny,nz,channel,solid,active,boundary,solver}=grid;
  const rule=solver?.wallRule;
  const out=addr(k,i);
  const stride=dir[0]+nx*(dir[1]+(channel?0:ny*dir[2]));
  let behind=addr(k-stride,i),far;
  if(rule==='quadratic' && q<.5) {
    const inside=n=>{
      const x=k%nx-n*dir[0],y=Math.floor(k/nx)%ny-n*dir[1];
      const z=channel?0:Math.floor(k/(nx*ny))-n*dir[2];
      return x>0 && x<nx-1 && y>=0 && y<ny && z>=0 && z<nz &&
        !solid[k-n*stride] && (!active || active[k-n*stride]) &&
        !boundary.distance(k-(n-1)*stride,reverse);
    };
    if(!inside(1)) behind=null;
    else if(inside(2)) far=addr(k-2*stride,i);
    if(counts) {
      const key=behind==null?'half':far==null?'linear':'quadratic';
      counts[key]++;
    }
  }
  return stencil(q,out,behind,far,addr(k,reverse),rule);
}

export function returning(f,table,k,extended) {
  const b=f[table[k+1]];
  const linear=b+table[k+2]*(f[table[k]]-b);
  return extended ? linear+table[k+4]*(f[table[k+3]]-b) : linear;
}

// 0번 분포만 변경하면 운동량은 그대로 유지된다. 음수 검사는 물리 분포에서 한다.
export function conserveRest(f,leak,weights,shifted){
  f[0]-=leak;
  for(let i=0;i<f.length;i++){
    const physical=f[i]+(shifted?weights[i]:0);
    if(!(physical>=0 && Number.isFinite(physical)))throw Error('보존형 반사 후 음수 또는 비유한 분포');
  }
}
