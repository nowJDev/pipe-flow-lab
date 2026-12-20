// 원통 벽 양쪽의 밀도와 독립 출구 잔차를 읽고 같은 물리 시간의 표본을 집계한다.
export function schedule(d,u,stopT){
  const count=t=>{
    const steps=Math.round(t*d/u);
    if(!Number.isSafeInteger(steps)||steps<1||Math.abs(steps*u/d-t)>1e-9)
      throw Error('격자 속도로 공통 물리 시각을 정확히 표현할 수 없습니다.');
    return steps;
  };
  return {ramp:count(3.2),period:count(.16),minSteps:count(47.2),maxSteps:count(stopT??223.2)};
}

export function probe(grid,at,u,method){
  const d=grid.D;
  const quadratic=['quadratic','both'].includes(method);
  const wy=['transverse','both'].includes(method)?[1.125,-.125]:[1];
  const pressure=[];
  for(const sign of [-1,1]){
    const x=sign<0?1.5*d:2.5*d+1;
    // 고정된 x/D=1.5, 2.5까지 유체 측 셀 중심에서 외삽한다.
    const t=.5+sign*(grid.solver?.originShift??0);
    const wx=quadratic?[(1+t)*(2+t)/2,-t*(2+t),t*(1+t)/2]:[1+t,-t];
    let sum=0;
    for(let j=0;j<wy.length;j++)for(const y of [2*d-1-j,2*d+j]){
      let row=0;
      for(let i=0;i<wx.length;i++){
        const k=grid.index(x+sign*i,y,0),rho=at(k);
        if(grid.solid[k]||!Number.isFinite(rho))return null;
        row+=wx[i]*rho;
      }
      sum+=wy[j]*row/2;
    }
    pressure.push(sum);
  }
  return (pressure[0]-pressure[1])*(.2/u)**2/3;
}

export function faceResidual({grid:g,rho,velocity},nu){
  let peak=0;
  for(let y=0;y<g.ny;y++){
    const a=g.index(g.nx-2,y,0);
    const pressure=(1.875*rho[a]-1.25*rho[a-1]+.375*rho[a-2]-1)/3;
    const dx=i=>2*velocity[3*a+i]-3*velocity[3*a-3+i]+velocity[3*a-6+i];
    peak=Math.max(peak,Math.abs(pressure-nu*dx(0)),nu*Math.abs(dx(1)),nu*Math.abs(dx(2)));
  }
  return peak;
}

// 여덟 개의 짧은 행만 복사한다. 계산 격자 전체는 마지막 독립 검사 때 읽는다.
export function pressureReader(gpu,sim,u,method){
  const g=sim.grid, d=g.D;
  if(!gpu)return {read:()=>probe(g,k=>sim.rho[k],u,method)};
  const device=gpu.device,starts=[],map=new Map();
  for(let y=2*d-2;y<=2*d+1;y++)for(const x of [1.5*d-2,2.5*d+1]){
    const start=g.index(x,y,0);
    for(let i=0;i<3;i++)map.set(start+i,12*starts.length+4*i);
    starts.push(start);
  }
  const staging=device.createBuffer({size:starts.length*48,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  return {
    async read(){
      const encoder=device.createCommandEncoder();
      starts.forEach((k,i)=>encoder.copyBufferToBuffer(sim.field,k*16,staging,i*48,48));
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      try{
        const values=new Float32Array(staging.getMappedRange());
        return probe(g,k=>values[map.get(k)],u,method);
      } finally {staging.unmap();}
    },
    dispose:()=>staging.destroy(),
  };
}

const mean=xs=>xs.reduce((x,y)=>x+y,0)/xs.length;
function summarize(values){
  const avg=mean(values),span=Math.max(...values)-Math.min(...values);
  const sd=Math.sqrt(values.reduce((s,x)=>s+(x-avg)**2,0)/(values.length-1));
  const drift=Math.abs(mean(values.slice(0,5))-mean(values.slice(5)));
  const tolerance=Math.max(.0001,.01*Math.abs(avg));
  return {mean:avg,span,sd,drift,tolerance,stable:span<=tolerance&&drift<=tolerance/2};
}

export function windowMonitor(period,profile){
  const keys=['Cd','Cl','Cs','Cm','pressure'];
  const rows=[];
  let last=-1,result={count:0,stable:false};
  return (end,sample)=>{
    if(end<=last)return result;
    if(end-last!==period)rows.length=0;
    last=end;
    if(sample.residual<0||sample.fluxImbalance<0||!keys.concat('residual','fluxImbalance').every(k=>Number.isFinite(sample[k]))){
      rows.length=0;
      return result={count:0,stable:false,reason:'구간 표본 결측'};
    }
    rows.push({...sample,end});
    if(rows.length>10)rows.shift();
    if(rows.length<10)return result={count:rows.length,stable:false,reason:'검사 구간 부족'};
    const stats=Object.fromEntries(keys.map(k=>[k,summarize(rows.map(r=>r[k]))]));
    const reasons=[];
    for(const [key,{span,drift,tolerance}] of Object.entries(stats)){
      if(span>tolerance)reasons.push(key+' 범위');
      if(drift>tolerance/2)reasons.push(key+' 전후반 차이');
    }
    const maxFlux=Math.max(...rows.map(r=>r.fluxImbalance));
    const maxResidual=Math.max(...rows.map(r=>r.residual));
    if(maxFlux>(profile==='target'?.0005:.001))reasons.push('유량');
    if(maxResidual>1e-5)reasons.push('잔차');
    return result={count:10,stable:!reasons.length,reason:reasons.length?reasons.join(' · ')+' 미안정':undefined,
      reasons,startStep:end-10*period,endStep:end,maxFlux,maxResidual,stats,samples:rows.slice()};
  };
}
