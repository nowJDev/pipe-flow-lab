// 압력 보정식의 장축을 반으로 줄이고 적분 유량을 보존하는 V 주기를 푼다.
const axes=[0,1,2];
const norm=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0));
const subtract=(a,b)=>a.map((x,i)=>x-b[i]);
const length=(a,b)=>Math.hypot(...subtract(a,b));
const check=(ok,msg)=>{if(!ok)throw RangeError(msg);};

function columns(cells,axis){
  const lines=new Map();
  for(const [i,c] of cells.entries()){
    const key=c.center.filter((_,d)=>d!==axis).join();
    if(!lines.has(key))lines.set(key,[]);
    lines.get(key).push(i);
  }
  return Array.from(lines.values(),line=>line.sort((a,b)=>cells[a].center[axis]-cells[b].center[axis]));
}

export function coarsen({cells,faces}){
  const counts=axes.map(d=>new Set(cells.map(c=>c.center[d])).size);
  check(counts.reduce((s,x)=>s*x,1)===cells.length,'직교 곱격자 필요');
  const axis=counts.indexOf(Math.max(...counts));
  if(counts[axis]<4)return null;
  const parent=[],weights=[],coarse=[],patches=new Map();
  for(const line of columns(cells,axis)){
    const first=coarse.length;
    for(let i=0;i<line.length;i+=2){
      const a=cells[line[i]],b=cells[line[i+1]],center=a.center.slice();
      const V=a.V+(b?.V??0);
      if(b)center[axis]+=(b.center[axis]-center[axis])*b.V/V;
      parent[line[i]]=coarse.length;
      if(b)parent[line[i+1]]=coarse.length;
      coarse.push({center,V});
    }
    for(const i of line){
      const x=cells[i].center[axis],a=parent[i];
      const b=Math.max(first,Math.min(coarse.length-2,x<coarse[a].center[axis]?a-1:a));
      const t=(x-coarse[b].center[axis])/(coarse[b+1].center[axis]-coarse[b].center[axis]);
      weights[i]=[b,t];
    }
  }
  for(const {owner:i,neighbour:j,center,coeff} of faces){
    if(!coeff||parent[i]===parent[j])continue;
    const owner=parent[i],neighbour=parent[j];
    const key=owner+'-'+neighbour+'-'+(j==null?center.join():'');
    if(!patches.has(key))patches.set(key,{owner,neighbour,center,coeff:0});
    const distance=length(cells[i].center,cells[j]?.center??center);
    const scale=length(coarse[owner].center,coarse[neighbour]?.center??center);
    patches.get(key).coeff+=coeff*distance/scale;
  }
  return {cells:coarse,faces:[...patches.values()],parent,weights};
}

export function restrict({parent,cells},r){
  const result=new Float64Array(cells.length);
  for(let i=0;i<r.length;i++)result[parent[i]]+=r[i];
  return result;
}
export function prolong({weights},x){
  return Float64Array.from(weights,([a,t])=>x[a]+t*(x[a+1]-x[a]));
}

function hierarchy(mesh){
  const {cells,faces}=mesh;
  const A=cells.map(()=>({diagonal:0,edges:[]}));
  let fixed=false;
  for(const {coeff:c,owner:i,neighbour:j} of faces){
    check(Number.isFinite(c)&&c>=0,'면 계수 오류');
    A[i].diagonal+=c;
    if(j==null){fixed||=c>0;continue;}
    A[j].diagonal+=c;
    A[i].edges.push([j,c]);
    A[j].edges.push([i,c]);
  }
  check(fixed,'압력 기준 누락');
  check(A.every(a=>a.diagonal>0),'압력 대각 오류');
  const coarse=coarsen(mesh);
  return {...mesh,A,lines:columns(cells,1),next:coarse&&hierarchy(coarse)};
}

function residual({A},b,x){
  return b.map((value,i)=>{
    let r=value-A[i].diagonal*x[i];
    for(const [j,c] of A[i].edges)r+=c*x[j];
    return r;
  });
}

// 양의 정부호 거친 문제를 소거한다. 모든 축이 최대 3셀일 때만 호출한다.
function direct({A},b){
  const M=A.map(({diagonal,edges},i)=>{
    const row=new Float64Array(A.length);
    row[i]=diagonal;
    for(const [j,c] of edges)row[j]-=c;
    return row;
  });
  const x=b.slice();
  for(let i=0;i<A.length;i++){
    check(M[i][i]>0,'거친 압력 행렬 특이');
    for(let j=i+1;j<A.length;j++){
      const t=M[j][i]/M[i][i];
      for(let k=i;k<A.length;k++)M[j][k]-=M[i][k]*t;
      x[j]-=t*x[i];
    }
  }
  for(let i=A.length-1;i>=0;i--){
    for(let j=i+1;j<A.length;j++)x[i]-=M[i][j]*x[j];
    x[i]/=M[i][i];
  }
  return x;
}

function smooth({A,lines},b,x,lineRelax){
  for(let sweep=0;sweep<2;sweep++){
    if(!lineRelax){
      const r=residual({A},b,x);
      for(let i=0;i<x.length;i++)x[i]+=.75*r[i]/A[i].diagonal;
      continue;
    }
    for(const line of lines){
      const alpha=new Float64Array(line.length);
      for(let k=0;k<line.length;k++){
        const i=line[k],a=A[i];
        let left=0,right=0,r=b[i];
        for(const [j,c] of a.edges){
          if(j===line[k-1])left+=c;
          else if(j===line[k+1])right+=c;
          else r+=c*x[j];
        }
        const d=a.diagonal-left*(alpha[k-1]??0);
        alpha[k]=right/d;
        x[i]=(r+left*(x[line[k-1]]??0))/d;
      }
      for(let k=line.length-2;k>=0;k--)x[line[k]]+=alpha[k]*x[line[k+1]];
    }
  }
}

function cycle(level,b,x,line){
  const {next}=level;
  if(!next)return direct(level,b);
  smooth(level,b,x,line);
  const rhs=restrict(next,residual(level,b,x));
  const e=prolong(next,cycle(next,rhs,new Float64Array(rhs.length),line));
  for(let i=0;i<x.length;i++)x[i]+=e[i];
  smooth(level,b,x,line);
  return x;
}

export function solveCorrection(system,{maxCycles=12,tolerance=1e-7,smoother='line'}={}){
  const residuals=[];
  let cycles=0;
  try{
    check(Number.isInteger(maxCycles)&&maxCycles>0&&maxCycles<=100&&tolerance>0&&tolerance<1&&
      ['line','point'].includes(smoother),'다중격자 설정 오류');
    const root=hierarchy(system),b=Float64Array.from(system.rhs);
    check(b.length===root.A.length&&Number.isFinite(norm(b)),'압력 우변 오류');
    let correction=new Float64Array(b.length);
    residuals.push(norm(b));
    while(residuals.at(-1)>residuals[0]*tolerance&&cycles<maxCycles){
      correction=cycle(root,b,correction,smoother==='line');
      const normR=norm(residual(root,b,correction));
      cycles++;
      check(normR<residuals.at(-1),'다중격자 잔차 정체 또는 발산');
      residuals.push(normR);
    }
    return {correction,residuals,cycles,reason:null};
  }catch(e){
    if(!(e instanceof RangeError))throw e;
    return {correction:null,residuals,cycles,reason:e.message};
  }
}
