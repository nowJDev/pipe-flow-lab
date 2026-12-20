// 높은 종횡비의 개방 채널에서 벽 수직선의 결합 수송과 Anderson 가속을 처리한다.
export function lineSolve({lines,faces},field,diag,rhs,neighbours,relax,sweeps){
  const n=field.length,make=()=>new Float64Array(n);
  const mass=make(),low=make(),high=make(),c=make(),d=make();
  for(const f of faces){
    mass[f.owner]+=Math.abs(f.massFlux)*.5;
    if(f.neighbour!=null)mass[f.neighbour]+=Math.abs(f.massFlux)*.5;
  }
  for(const row of lines)for(const [k,i] of row.entries()){
    const rest=[];
    for(const [j,v] of neighbours[i]){
      if(j===row[k-1])low[i]=v;
      else if(j===row[k+1])high[i]=v;
      else rest.push([j,v]);
    }
    neighbours[i]=rest;
    // 수직 확산항은 같은 선에서 동시에 풀고 나머지 결합과 대류만 완화한다.
    const shift=(1/relax-1)*(mass[i]+rest.reduce((s,[,v])=>s+v,0));
    rhs[i]+=field[i]*shift;
    diag[i]+=shift;
  }
  for(let s=0;s<sweeps;s++)for(const row of lines){
    let lastC=0,lastD=0;
    for(const i of row){
      let v=rhs[i]+low[i]*lastD;
      for(const [j,w] of neighbours[i])v+=w*field[j];
      const pivot=diag[i]-low[i]*lastC;
      if(!(pivot>0))throw RangeError('채널 선 완화 대각 계수 오류');
      lastC=c[i]=high[i]/pivot;
      lastD=d[i]=v/pivot;
    }
    let next=0;
    for(let k=row.length-1;k>=0;k--){
      const i=row[k];
      next=field[i]=d[i]+c[i]*next;
    }
  }
  // 같은 선을 따라 변하지 않는 축방향 보정에 대응하는 대각 계수를 돌려준다.
  return diag.map((v,i)=>{
    const value=v-low[i]-high[i];
    if(!(value>0))throw RangeError('채널 압력 결합 계수 오류');
    return value;
  });
}

function dot(a,b){
  let s=0;
  for(let i=0;i<a.length;i++)s+=a[i]*b[i];
  return s;
}

export function channelAcceleration(state){
  const {cells,faces}=state;
  const width=6*cells.length+faces.length,depth=200;
  if(width*8*(depth*2+10)>64*2**20)throw RangeError('채널 가속 이력 64 MiB 한도 초과');
  const groups=new Map();
  for(const [i,a] of cells.entries()){
    const key=[a.center[0],a.center[2]].join();
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(i);
  }
  state.lines=Array.from(groups.values(),row=>row.sort((i,j)=>cells[i].center[1]-cells[j].center[1]));
  // 이력의 단위별 정규화에만 쓰며 실제 수렴 판정은 매번 원 방정식에서 수행한다.
  const scales=cells.map(a=>[1,1,1,.1,Math.max(.0001,a.k),a.omega]);
  function pack(){
    const result=new Float64Array(width);
    for(const [i,a] of cells.entries()){
      const fields=[...a.u,a.p,a.k,a.omega];
      for(let j=0;j<6;j++)result[i*6+j]=fields[j]/scales[i][j];
    }
    for(const [i,f] of faces.entries())result[6*cells.length+i]=f.massFlux/1e-5;
    return result;
  }
  let last;
  const history=[];
  function accelerate(previous){
    const y=pack(),g=y.map((v,i)=>v-previous[i]);
    const prior=last;
    last={g,y};
    if(!prior)return;
    const vec=g.map((v,i)=>v-prior.g[i]),dy=y.map((v,i)=>v-prior.y[i]);
    // 차분의 직교 기저를 만들고 같은 변환을 해 벡터 차분에도 적용한다.
    for(let pass=0;pass<2;pass++)for(const [a,b] of history){
      const r=dot(a,vec);
      for(let i=0;i<width;i++){vec[i]-=a[i]*r;dy[i]-=b[i]*r;}
    }
    const mag=Math.sqrt(dot(vec,vec));
    if(!(mag>1e-15)){history.length=0;return;}
    history.push([vec.map(v=>v/mag),dy.map(v=>v/mag)]);
    const solution=y.slice();
    for(const [a,b] of history){
      const q=dot(a,g);
      for(let i=0;i<width;i++)solution[i]-=b[i]*q;
    }
    if(history.length>=depth)history.length=0;
    if(!solution.every(Number.isFinite)||cells.some((_,i)=>solution[6*i+4]<=0||solution[6*i+5]<=0)){
      history.length=0;last=null;return;
    }
    for(const [i,a] of cells.entries()){
      const [u,v,w,p,k,omega]=scales[i].map((s,j)=>s*solution[6*i+j]);
      Object.assign(a,{u:[u,v,w],p,k,omega});
    }
    for(const [i,f] of faces.entries())f.massFlux=solution[6*cells.length+i]*1e-5;
  }
  return {pack,accelerate};
}
