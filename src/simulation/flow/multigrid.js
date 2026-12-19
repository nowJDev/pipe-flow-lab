// 레벨별 두 번의 하위 스텝을 제출하고 같은 물리 시각의 활성 셀만 집계한다.
import { gpuLattice, timed } from './webgpu.js';
import { metrics } from './reduce.js';
import { couple, selectExchange } from './coupling.js';
import { substeps } from './blocks.js';
import { packLocal, compressedBytes, logicalView } from './sparse.js';
import { allows, estimateBuffers } from './policy.js';

export async function multigrid(context,grids,config,checkpoint=async()=>{}) {
  const {device}=context;
  const {limits}=device;
  if((config.solver?.collision??config.conditions?.collision??'bgk')!=='bgk')
    throw Error('국소 격자는 BGK 충돌만 지원합니다.');
  if(grids.slice(0,-1).some(g=>g.boundary?.q.length)) throw Error('벽 링크는 최세밀 격자에서만 집계합니다.');
  if(config.solver?.wallRule==='quadratic'||grids.some(g=>g.solver?.wallRule==='quadratic'))
    throw Error('국소 격자의 이차 벽 보간은 지원하지 않습니다.');
  const plans=[];
  let estimate=0;
  for(const [i,g] of grids.entries()) {
    const candidate=config.sparse?packLocal(g,grids[i+1],config):g;
    const plan=compressedBytes(candidate)<0?candidate:g;
    plans.push(plan);
    // 19개 예외 주소 한 행의 최대 수는 옆면 셀과 물체 교차 링크 수의 합이다.
    const hits=g.boundary?.q.length ?? 0;
    const rows=Math.min(g.size,2*g.nx*(g.ny+g.nz)+hits);
    const shape={accumulation:config.solver?.accumulation,loadLinks:config.conditions?.requestLoads&&!config.loadError?hits:0,size:plan.size,linkBytes:plan.packed?.links.byteLength??4*(g.size+19*rows+3*hits),masked:true,
      paramsBytes:config.maxSteps*substeps(g)*Math.max(32,limits.minUniformBufferOffsetAlignment)};
    if(!allows(limits,g.D,shape) || limits.maxStorageBuffersPerShaderStage<6)
      throw Error('국소 격자 버퍼 한도 초과');
    estimate+=estimateBuffers(shape).total;
    if(g.faces) {
      const index=g.ghosts.byteLength+g.covered.byteLength+g.faces.byteLength
        +(plan.packed?.map.byteLength??0)+(plans[i-1].packed?.map.byteLength??0);
      const errors=g.faces.byteLength;
      if(index>Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)
        || Math.ceil(Math.max(g.ghosts.length,g.covered.length/2,g.faces.length/4)/128)>limits.maxComputeWorkgroupsPerDimension)
        throw Error('격자 교환 버퍼 한도 초과');
      estimate+=index+2*errors+80;
    }
  }
  if(estimate>768*2**20) throw Error('국소 격자 메모리 예산 초과');
  const levels=[], buffers=[], interfaces=[];
  const dispose=()=>{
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
    exchange=await selectExchange(context,config.fluxVariant,undefined,plans.some(g=>g.packed));
    for(const grid of plans) {
      const factor=substeps(grid);
      levels.push(logicalView(await gpuLattice(context,grid,{...config,skipLoads:grid!==plans.at(-1),
        ramp:factor*config.ramp,maxSteps:factor*config.maxSteps})));
      await checkpoint();
    }
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    try {
      for(let i=1;i<levels.length;i++) interfaces.push(couple({device,exchange},levels[i-1],levels[i],allocate));
    } finally {
      const errors=await Promise.all([device.popErrorScope(),device.popErrorScope()]);
      if(errors.some(Boolean)) throw Error(errors.find(Boolean).message);
    }
  } catch(error) {
    dispose();
    throw error;
  }
  function encode(pass,i,step) {
    levels[i].encodeStep(pass,step);
    const bridge=interfaces[i];
    if(!bridge) return;
    for(let half=0;half<2;half++){
      bridge.fill(pass,step,half);
      encode(pass,i+1,step*2+half);
    }
    bridge.sync(pass,step);
  }

  async function advance(from,to,inspect=false,display=true) {
    if(context.failed) throw Error(context.failed);
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    for(let step=from;step<to;step++) encode(pass,0,step);
    if(inspect) for(const level of levels) level.reduce.encode(pass);
    pass.end();
    for(const level of levels) level.copy(encoder,inspect,display);
    if(display) for(const bridge of interfaces) bridge.copy(encoder);
    device.queue.submit([encoder.finish()]);
    const tasks=levels.map(level=>level.read(inspect,display));
    if(display) for(const bridge of interfaces) tasks.push(timed(bridge.read(),3000));
    const values=await Promise.all(tasks);
    if(display) sim.interfaceFluxError=values.slice(levels.length);
    if(inspect) {
      const totals=values[0];
      for(let i=1;i<levels.length;i++) {
        totals[0]+=values[i][0]/8**i;
        totals[1]+=values[i][1]/8**i;
      }
      return metrics(totals);
    }
  }

  const sim={...levels[0],encodeStep:(pass,step)=>encode(pass,0,step),takeLoads:levels.at(-1).takeLoads,fluxVariant:exchange.variant,levels,advance,dispose,readField:()=>advance(0,0,false,true),
    allocatedBytes:levels.reduce((s,l)=>s+l.allocatedBytes,0)+buffers.reduce((s,b)=>s+b.size,0),
    sparse:plans.some(g=>g.packed),activeCells:grids.reduce((s,g)=>s+g.activeCells,0)};
  sim.denseBytes=sim.allocatedBytes-plans.reduce((s,g)=>s+compressedBytes(g),0);
  return sim;
}
