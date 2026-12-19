// D3Q19의 가중 직교 모멘트와 CPU·WGSL의 공통 완화 연산을 생성한다.
export function basis(directions,weights) {
  if(directions.length!==19 || directions[0].some(Boolean) ||
    directions.some((d,i)=>i%2 && d.some((v,j)=>v!==-directions[i+1][j])))
    throw Error('D3Q19 방향 순서 오류');
  const columns=directions.map(([x,y,z])=>[
    1,x,y,z,x*x+y*y+z*z,x*x-y*y,x*x+y*y-2*z*z,x*y,y*z,z*x,
    x*x*y,x*x*z,y*y*x,y*y*z,z*z*x,z*z*y,x*x*y*y,y*y*z*z,z*z*x*x,
  ]);
  const matrix=[];
  const dot=(a,b)=>a.reduce((s,x,i)=>s+weights[i]*x*b[i],0);
  for(let j=0;j<19;j++){
    const row=columns.map(c=>c[j]);
    for(const prev of matrix){
      const coefficient=dot(row,prev);
      for(let i=0;i<19;i++) row[i]-=coefficient*prev[i];
    }
    const norm=Math.sqrt(dot(row,row));
    if(!(norm>1e-12)) throw Error('종속 모멘트 기저');
    matrix.push(row.map(x=>Math.abs(x)<1e-14?0:x/norm));
  }
  const inverse=weights.map((w,i)=>matrix.map(row=>w*row[i]));
  return {matrix,inverse};
}

function transform(directions,weights,rates) {
  const {matrix,inverse}=basis(directions,weights);
  const factors=[rates.bulk,...Array(5).fill(rates.shear),...Array(6).fill(rates.third),...Array(3).fill(rates.fourth)];
  // 밀도와 3축 운동량은 충돌로 바꾸지 않는다.
  return {project:matrix.slice(4),recover:inverse.map(row=>row.slice(4).map((x,j)=>x*factors[j]))};
}

export function momentStep(directions,weights,rates) {
  const {project,recover}=transform(directions,weights,rates);
  const moments=new Float64Array(project.length);
  const multiply=(rows,x,y)=>{
    for(let i=0;i<rows.length;i++){
      let s=0;
      for(let j=0;j<rows[i].length;j++) s+=rows[i][j]*x[j];
      y[i]=s;
    }
  };
  return (delta,out)=>{
    multiply(project,delta,moments);
    multiply(recover,moments,out);
  };
}

export function momentShader(directions,weights,rates) {
  const {project,recover}=transform(directions,weights,rates);
  const dot=(row,name)=>row.map((x,i)=>x?`(${x}f)*${name}${i}`:'').filter(Boolean).join('+');
  const code=project.map((row,k)=>`let m${k}=${dot(row,'d')};`).join('\n');
  return {code,delta:i=>`(${dot(recover[i],'m')})`};
}
