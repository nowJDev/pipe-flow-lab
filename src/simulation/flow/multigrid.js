// 레벨별 두 번의 하위 스텝을 제출하고 같은 물리 시각의 활성 셀만 집계한다.
import { gpuLattice, timed, checkAllocation } from './webgpu.js';
import { metrics } from './reduce.js';
import { couple, selectExchange, balanceReport } from './coupling.js';
import { localRates,tau } from './conditions.js';
import { substeps } from './blocks.js';
import { packLocal, compressedBytes, logicalView } from './sparse.js';
import { allows, estimateBuffers, dispatchArgs } from './policy.js';
import { mergeLevelLoads, estimatePeak } from './tile-study.js';
import { readSlots } from './read-slots.js';

export async function multigrid(context,grids,config,checkpoint=async()=>{}) {
  const start=performance.now();
  const {device}=context;
  const {limits}=device;
  const {dispatch='direct',workgroupSize=128,doubleRead=false,reduceFlux=false}=config;
  const auditFlux=config.schemaVersion==='4.0';
  const transferSolver={...config.solver,auditFlux};
  const layout=config.layout??'direction';
  if(!['direction','block'].includes(layout)||layout==='block'&&!grids[1]?.tiles)
    throw Error('블록 내 방향별 저장은 다중 블록 전용입니다.');
  if(!['direct','indirect'].includes(dispatch)) throw Error('격자 제출 방식 오류');
  const population=config.solver?.population??'raw';
  if(grids.some(g=>g.solver?.population && g.solver.population!==population))
    throw Error('격자 사이에 분포 표현이 일치하지 않습니다.');
  if(population!=='raw' && config.schemaVersion!=='4.0')
    throw Error('국소 격자 교환은 원래 분포만 지원합니다.');
  if(doubleRead&&(config.solver?.forceMode??'legacy')!=='legacy')
    throw Error('이중 읽기는 기본 하중에서만 지원합니다.');
  if(config.blockMode && grids.slice(1).some(g=>config.blockMode!==(g.tiles?'tiles':'box')))
    throw Error('요청과 블록 배치가 일치하지 않습니다.');
  if(config.schemaVersion!=='4.0' && (config.solver?.collision??config.conditions?.collision??'bgk')!=='bgk')
    throw Error('국소 격자는 BGK 충돌만 지원합니다.');
  for(const [i,g] of grids.entries()) {
    if(i && g.D!==2*grids[i-1].D) throw Error('격자 교환은 인접 2대 1 레벨만 지원합니다.');
    if(config.schemaVersion==='4.0') localRates(config.solver,tau(g.D,config.conditions));
  }
  const owned=grids.some(g=>g.ownsWalls);
  if(grids.slice(0,-1).some(g=>g.boundary?.q.length&&!g.ownsWalls)) throw Error('벽 링크는 최세밀 격자에서만 집계합니다.');
  if(config.solver?.wallRule==='quadratic'||grids.some(g=>g.solver?.wallRule==='quadratic'))
    throw Error('국소 격자의 이차 벽 보간은 지원하지 않습니다.');
  const plans=[],args=[];
  // 직전 해석기는 dispose 후 교체한다. 남아 있는 표본·표시 배열과 호스트 준비 단계의 최고값은 별도 계상한다.
  const {hostLive=0,gpuLive=0,sampleBytes=0}=config;
  if(![hostLive,gpuLive,sampleBytes].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('격자 메모리 추정 오류');
  let estimate=gpuLive,hostBytes=hostLive+sampleBytes,temporaryBytes=0;
  for(const [i,g] of grids.entries()) {
    const candidate=config.sparse||g.tiles?packLocal(g,grids[i+1],config):g;
    const plan=g.tiles||compressedBytes(candidate)<0?candidate:g;
    temporaryBytes=Math.max(temporaryBytes,candidate.packed?.temporaryBytes??0);
    plans.push(plan);
    args.push(dispatchArgs(limits,plan.size,workgroupSize));
    // 19개 예외 주소 한 행의 최대 수는 옆면 셀과 물체 교차 링크 수의 합이다.
    const hits=g.boundary?.q.length ?? 0;
    const rows=Math.min(g.size,2*g.nx*(g.ny+g.nz)+hits);
    const shape={accumulation:config.solver?.accumulation,loadLinks:config.conditions?.requestLoads&&!config.loadError?hits:0,size:plan.size,linkBytes:plan.packed?.links.byteLength??4*(g.size+19*rows+3*hits),masked:true,
      paramsBytes:config.maxSteps*substeps(g)*Math.max(32,limits.minUniformBufferOffsetAlignment)};
    if(config.activeList)shape.linkBytes+=4*(plan.size+1);
    if(!allows(limits,g.D,shape) || limits.maxStorageBuffersPerShaderStage<(auditFlux?7:6))
      throw Object.assign(Error('국소 격자 버퍼 한도 초과'),{code:'grid-budget'});
    const spec=estimateBuffers(shape);
    estimate+=spec.total+(doubleRead?spec.inspect:0)+(dispatch==='indirect'?12:0);
    if(population==='shifted') hostBytes+=4*(plan.size+(plan.packed?g.size:0));
    hostBytes+=spec.hostArrays+24*plan.size+3*g.size+(plan.packed?20*g.size:0);
    if(g.boundary) hostBytes+=g.boundary.offsets.byteLength+14*hits;
    if(g.faces) {
      const index=g.ghosts.byteLength+g.covered.byteLength+g.faces.byteLength
        +(plan.packed?.map.byteLength??0)+(plans[i-1].packed?.map.byteLength??0);
      const planes=auditFlux?4:1;
      const errors=planes*(g.faces.byteLength+(reduceFlux?16:0));
      if(Math.max(index,errors)>Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)
        || Math.ceil(Math.max(g.ghosts.length,g.covered.length/2,g.faces.length/4)/128)>limits.maxComputeWorkgroupsPerDimension)
        throw Object.assign(Error('격자 교환 버퍼 한도 초과'),{code:'grid-budget'});
      estimate+=index+errors+(reduceFlux?planes*(doubleRead?32:16):errors)+80;
      hostBytes+=index+g.ghosts.byteLength+g.covered.byteLength+g.faces.byteLength;
    }
  }
  // 단일 바인딩 한도는 위의 레벨별 검사에서 확인한다. 이전 해와 표본은 세대 교체가 끝날 때까지 보유한다.
  const peak=estimatePeak({live:[{space:'host',bytes:hostLive},{space:'gpu',bytes:gpuLive,aggregate:true}]},
    {live:[{space:'host',bytes:hostBytes-hostLive},{space:'gpu',bytes:estimate-gpuLive,aggregate:true}],
      prepare:[{space:'host',bytes:Math.max(temporaryBytes,(grids[0].hostPlanBytes??0)+hostLive+sampleBytes-hostBytes)}]},
    {hostBudget:config.hostBudget,gpuBudget:config.gpuBudget});
  hostBytes=peak.hostBytes;
  if(!peak.fits)throw Object.assign(Error('국소 격자 '+peak.reason+' · 호스트 '+hostBytes+' B, GPU '+estimate+' B'),{code:'grid-budget'});
  const levels=[], buffers=[], interfaces=[],indirect=[],headers=[];
  const planEpoch=config.planEpoch??grids[0].planEpoch??0;
  const reads=readSlots(config.jobId,planEpoch,doubleRead);
  const dispose=()=>{
    reads.cancel();
    levels.forEach(s=>s.dispose());
    buffers.forEach(b=>b.destroy());
  };
  function allocate(size,usage,data) {
    const buffer=device.createBuffer({size,usage:usage|(data?GPUBufferUsage.COPY_DST:0)});
    buffers.push(buffer);
    if(data) device.queue.writeBuffer(buffer,0,data);
    return buffer;
  }
  let exchange;
  try {
    exchange=await selectExchange(context,config.fluxVariant,undefined,plans.some(g=>g.packed),layout==='block',transferSolver);
    for(const grid of plans) {
      const factor=substeps(grid);
      levels.push(logicalView(await gpuLattice(context,grid,{...config,localTransfer:true,skipLoads:owned?!grid.ownsWalls:grid!==plans.at(-1),
        ramp:factor*config.ramp,maxSteps:factor*config.maxSteps})));
      await checkpoint();
    }
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    try {
      for(const [i,level] of levels.entries()) {
        if(config.activeList)args[i]=dispatchArgs(limits,level.dispatchCount,workgroupSize);
        if(dispatch==='indirect') indirect.push(allocate(12,GPUBufferUsage.INDIRECT,args[i]));
        if(doubleRead) headers.push(allocate(level.header,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST));
        if(i) interfaces.push(couple({device,exchange,reduceFlux,doubleRead,solver:transferSolver},levels[i-1],level,allocate));
      }
    } finally {
      const errors=await Promise.all([device.popErrorScope(),device.popErrorScope()]);
      checkAllocation(errors,context.failed);
    }
  } catch(error) {
    dispose();
    throw error;
  }
  function encode(pass,i,step) {
    levels[i].encodeStep(pass,step,indirect[i]);
    const bridge=interfaces[i];
    if(!bridge) return;
    for(let half=0;half<2;half++){
      bridge.fill(pass,step,half);
      encode(pass,i+1,step*2+half);
    }
    bridge.sync(pass,step);
  }

  const performanceStats={submissions:0,readBytes:0,setupMs:performance.now()-start,solveMs:0,
    dispatch,workgroupSize,doubleRead,reduceFlux,layout,hostBytes,hostLive,sampleBytes,temporaryBytes,phases:peak.phases,estimatedBytes:estimate};
  async function advance(from,to,inspect=false,display=true) {
    const ticket=await reads.acquire(to,display);
    try {
      if(context.failed) throw Error(context.failed);
      reads.assert(ticket);
      const result=await submit(from,to,inspect,display,ticket);
      if(context.failed) throw Error(context.failed);
      reads.release(ticket);
      return result;
    } catch(error) {
      reads.cancel(error.message);
      throw error;
    }
  }

  async function submit(from,to,inspect,display,ticket) {
    const before=performance.now();
    const staging=i=>ticket.index?headers[i]:undefined;
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    for(let step=from;step<to;step++) encode(pass,0,step);
    if(inspect) for(const level of levels) level.reduce.encode(pass);
    if(display||inspect&&reduceFlux) for(const bridge of interfaces) bridge.reduce(pass);
    pass.end();
    for(const [i,level] of levels.entries()) {
      level.copy(encoder,inspect,display,staging(i));
      performanceStats.readBytes+=(inspect?level.header:4)+(display?level.field.size:0);
    }
    const flux=display||inspect&&reduceFlux;
    if(flux) for(const bridge of interfaces) {
      bridge.copy(encoder,ticket.index);
      performanceStats.readBytes+=bridge.readBytes;
    }
    device.queue.submit([encoder.finish()]);
    performanceStats.submissions++;
    await ticket.previous;
    reads.assert(ticket);
    const tasks=levels.map((level,i)=>level.read(inspect,display,staging(i)));
    if(flux) for(const bridge of interfaces) tasks.push(timed(bridge.read(ticket.index),3000));
    const values=await Promise.all(tasks);
    reads.assert(ticket);
    performanceStats.solveMs+=performance.now()-before;
    if(flux) {
      const rows=values.slice(levels.length);
      sim.interfaceFluxError=rows.map(v=>v.slice(0,4));
      if(auditFlux) sim.interfaceBalance=rows.map((v,i)=>balanceReport(v,grids[i].D));
    }
    if(inspect) {
      const totals=values[0];
      for(let i=1;i<levels.length;i++) {
        totals[0]+=values[i][0]/8**i;
        totals[1]+=values[i][1]/8**i;
      }
      return metrics(totals);
    }
  }

  const takeLoads=owned?(config.conditions?.requestLoads&&!config.loadError?()=>mergeLevelLoads(levels):undefined)
    :levels.at(-1).takeLoads;
  const sim={...levels[0],encodeStep:(pass,step)=>encode(pass,0,step),takeLoads,fluxVariant:exchange.variant,levels,advance,dispose,readField:()=>advance(0,0,false,true),
    performanceStats,blockStats:grids.map((g,i)=>({d:g.D,blocks:g.tiles?.length??1,candidates:g.candidates??1,
      slots:plans[i].size,dispatched:levels[i].dispatchCount,ghosts:g.ghosts?.length??0,planEpoch})),
    allocatedBytes:levels.reduce((s,l)=>s+l.allocatedBytes,0)+buffers.reduce((s,b)=>s+b.size,0),
    sparse:Boolean(config.sparse&&plans.some(g=>g.packed)),activeCells:grids.reduce((s,g)=>s+g.activeCells,0)};
  sim.denseBytes=sim.allocatedBytes-plans.reduce((s,g)=>s+compressedBytes(g),0);
  return sim;
}
