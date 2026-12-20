// 장치별 파이프라인을 준비하고 한 번에 한 묶음만 제출한 뒤 유동장을 읽는다.
import { planLinks, createCheck, weights, U, directions, opposite } from './lbm.js';
import { massPlan } from './mass-balance.js';
import { metrics, reducers, reduction } from './reduce.js';
import { allows, estimateBuffers } from './policy.js';
import { loadPlan } from './loads.js';
import { gpuLoads } from './load-gpu.js';
import { tau, collisionRates } from './conditions.js';
import { wgsl, flowShader } from './shader.js';

// 드라이버가 응답하지 않아도 CPU 요청이 대기열에 남지 않도록 한다.
export async function timed(promise, ms, release) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (release) promise.then(release, () => {});
      reject(Error('GPU 응답 시간 초과'));
    }, ms);
  });
  try { return await Promise.race([promise, timeout]); }
  finally { clearTimeout(timer); }
}

export class NumericError extends Error {}

// popErrorScope 순서는 메모리, 검증이다. 장치 손실과 검증 오류는 재계획으로 가리지 않는다.
export function checkAllocation([memory,validation],lost){
  if(lost||validation)throw Error(lost||validation.message);
  if(memory)throw Object.assign(Error(memory.message||'GPU 메모리 준비 실패'),{code:'grid-budget'});
}

// 단일 버퍼 상한만 장치 범위 안에서 요청한다. 실패한 어댑터를 재사용하지 않는다.
export async function flowDevice(gpu,timestamps=false) {
  for(const extended of [true,false]) {
    const adapter=await gpu.requestAdapter();
    if(!adapter||!allows(adapter.limits,8)) throw Error('기본 격자를 지원하는 GPU가 없습니다.');
    const options=timestamps&&adapter.features.has('timestamp-query')?{requiredFeatures:['timestamp-query']}:{};
    const maxBufferSize=Math.min(256*2**20,adapter.limits.maxBufferSize);
    const maxStorageBufferBindingSize=Math.min(maxBufferSize,adapter.limits.maxStorageBufferBindingSize);
    if(!extended||maxStorageBufferBindingSize<=128*2**20) return adapter.requestDevice(options);
    try {
      return await adapter.requestDevice({...options,requiredLimits:{maxBufferSize,maxStorageBufferBindingSize}});
    } catch {
      // 선택 한도가 거절되면 다음 어댑터에 기본 조건으로 한 번만 요청한다.
    }
  }
}

export async function connect({timestamps=false}={}) {
  if (!self.isSecureContext || !navigator.gpu) throw Error('이 환경에서 WebGPU를 사용할 수 없습니다.');
  const device = await flowDevice(navigator.gpu,timestamps);
  const context = { device };
  device.lost.then(() => { context.failed = 'GPU 연결이 끊어졌습니다.'; });
  device.onuncapturederror = () => { context.failed = 'GPU 명령을 처리할 수 없습니다.'; };
  try {
    const types = ['read-only-storage', 'storage', 'read-only-storage', 'storage', 'uniform', 'storage'];
    context.layout = device.createBindGroupLayout({
      entries: types.map((type, binding) => ({
        binding, visibility: GPUShaderStage.COMPUTE, buffer: { type, hasDynamicOffset: binding === 4 },
      })),
    });
    context.pipeline = await device.createComputePipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [context.layout] }),
      compute: { module: device.createShaderModule({ code: wgsl }), entryPoint: 'main' },
    });
    context.reduce = await reducers(device);
    const l = device.limits;
    context.limits = [l.maxBufferSize, l.maxStorageBufferBindingSize, l.maxStorageBuffersPerShaderStage,
      l.maxComputeWorkgroupsPerDimension, l.maxComputeInvocationsPerWorkgroup, l.maxComputeWorkgroupSizeX].join('/');
    const info=device.adapterInfo;
    context.deviceId=JSON.stringify([info?.vendor,info?.architecture,info?.device,info?.description,context.limits]);
    return context;
  } catch (error) {
    device.destroy();
    throw error;
  }
}

function uniforms({ D, size, nx, ny, ghosts, channel }, { maxSteps, ramp, conditions, initialSpeed }, stride) {
  const values = new Float32Array(maxSteps * stride);
  const uint = new Uint32Array(values.buffer);
  const speed=initialSpeed??conditions?.uLat??U;
  let last = ramp ? 0 : speed;
  for (let i = 0; i < maxSteps; i++) {
    const offset = stride * i;
    const target = speed * (1 - Math.cos(Math.PI * Math.min((i + 1) / ramp, 1))) / 2;
    values[offset] = target;
    values[offset+1] = target - last;
    values[offset+2] = 1 / tau(D,conditions);
    uint[offset+3] = nx;
    uint[offset+4] = size;
    uint[offset+5] = ny;
    uint[offset+6] = ghosts ? 1 : 0;
    uint[offset+7] = channel ? 1 : 0;
    last = target;
  }
  return values;
}

// 링크 뒤에 갱신할 셀 주소와 길이를 붙인다. 기존 벽면 링크의 절대 주소는 바뀌지 않는다.
export function activeLinks(links,n){
  if(!Number.isSafeInteger(n)||n<=0||n>links.length)throw RangeError('활성 셀 주소 길이 오류');
  let count=0;
  for(let k=0;k<n;k++)if(links[k]!==0xffffffff)count++;
  if(!count)throw Error('갱신 가능한 셀이 없습니다.');
  const packed=new Uint32Array(links.length+count+1);
  packed.set(links);
  let i=links.length;
  for(let k=0;k<n;k++)if(links[k]!==0xffffffff)packed[i++]=k;
  packed[i]=count;
  return {links:packed,count};
}

export async function gpuLattice(context, grid, config) {
  if(config.solver?.storage?.startsWith('f64')) throw Error('GPU 장치는 배정밀 기준 경로를 지원하지 않습니다.');
  const { device, layout } = context;
  const { size: n, D } = grid;
  if (!allows(device.limits, D, {size:n,linkBytes:4*n,paramsBytes:32})) throw Error('격자가 GPU 한도를 초과합니다.');
  const rates=collisionRates(config.solver,tau(D,config.conditions));
  if(grid.ghosts && !config.localTransfer && rates.collision!=='bgk') throw Error('국소 격자는 BGK 충돌만 지원합니다.');
  const {population='raw',forceMode='legacy',wallRule='bfl'}=config.solver??{};
  const {workgroupSize=128}=config;
  if(![64,128,256].includes(workgroupSize) || workgroupSize>device.limits.maxComputeInvocationsPerWorkgroup ||
    workgroupSize>device.limits.maxComputeWorkgroupSizeX || Math.ceil(n/workgroupSize)>device.limits.maxComputeWorkgroupsPerDimension)
    throw Error('GPU 작업 그룹 한도 초과');
  const shifted=population==='shifted';
  const deltaField=shifted && config.localTransfer===true;
  if(grid.ghosts && shifted && !deltaField)throw Error('국소 격자 교환은 원래 분포만 지원합니다.');
  const block=Boolean(grid.packed?.block);
  const activeList=Boolean(config.activeList);
  const variant={workgroupSize,population,forceMode,wallRule,block,deltaField,activeList};
  const extended=grid.solver?.wallRule==='quadratic';
  const face=config.solver?.inletRule==='face';
  const loadStride=extended?11:9;
  let pipeline=context.pipeline,outlet;
  const key=JSON.stringify([rates,extended,face,variant]);
  if(activeList || rates.collision!=='bgk' || extended || face || shifted || block || wallRule==='conservative' || workgroupSize!==128){
    if(context.variant?.key!==key) {
      const code=flowShader(rates,extended,face,variant);
      const candidate=await device.createComputePipelineAsync({
        layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
        compute:{module:device.createShaderModule({code}),entryPoint:'main'},
      });
      context.variant={key,pipeline:candidate};
      pipeline=candidate;
    } else pipeline=context.variant.pipeline;
  }
  const B = GPUBufferUsage;
  const buffers = [];
  const wallResources={};
  const dispose = () => {
    wallResources.cache?.clear();
    buffers.forEach(buffer=>buffer.destroy());
  };
  function allocate(size, usage, data) {
    const buffer = device.createBuffer({ size, usage: usage | (data ? B.COPY_DST : 0) });
    buffers.push(buffer);
    if (data) device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  const { links, ends } = grid.packed ?? planLinks(grid, true, true);
  if (grid.hidden) for(let k=0;k<n;k++) if(grid.hidden[k]) links[k]=0xffffffff;
  if (grid.ghosts && !grid.packed) for(const k of grid.ghosts) links[k]=0xffffffff;
  const dispatch=activeList?activeLinks(links,n):{links,count:n};
  const initial = new Float32Array(19*n);
  const {conditions}=config;
  const speed=config.initialSpeed??conditions?.uLat??U;
  weights.forEach((weight,i)=>{
    const t=3*directions[i][0]*speed;
    const f=shifted ? (config.ramp?0:weight*(t+.5*t*t-1.5*speed*speed)) : config.ramp ? weight : weight*(1+t+.5*t*t-1.5*speed*speed);
    if(block) for(let base=0;base<n;base+=512) {
      const width=Math.min(512,n-base);
      initial.fill(f,19*base+i*width,19*base+(i+1)*width);
    } else initial.fill(f,i*n,(i+1)*n);
  });
  const stride = Math.max(32, device.limits.minUniformBufferOffsetAlignment);
  const params = uniforms(grid, config, stride / 4);
  const plan=conditions?.requestLoads && !config.loadError && !config.skipLoads
    ? (grid.packed?.loadData ? {data:grid.packed.loadData} : loadPlan(grid,conditions.reference.originD,true)) : null;
  const data=plan?.data;
  const accumulation=config.solver?.accumulation??'plain';
  if(data && !data.length) throw Error('벽 교점 누락');
  const spec = {accumulation,loadStride,loadLinks:data?data.length/loadStride:0,size:n,linkBytes:dispatch.links.byteLength,paramsBytes:params.byteLength,masked:Boolean(grid.active)};
  if (!allows(device.limits,D,spec)) throw Error('경계 자료가 GPU 한도를 초과합니다.');
  const massSpec=massPlan(grid,config,directions,opposite);
  const budget=estimateBuffers(spec);
  const header=budget.inspect+(massSpec?.bytes??0),allocatedBytes=budget.total+(massSpec?.total??0);
  if(massSpec && (allocatedBytes>768*2**20 || n*16+header>device.limits.maxBufferSize))throw Error('D3Q19 수지 버퍼 한도 초과');
  const deltaRho=deltaField?new Float32Array(n):undefined;
  const rho = new Float32Array(n).fill(1);
  const velocity = new Float32Array(3*n);
  if(!config.ramp)for(let k=0;k<n;k++)if(links[k]!==0xffffffff||(!grid.packed&&!grid.solid?.[k]))velocity[3*k]=speed;
  let mass, field, defaultStaging, fault, groups, reduce, populations, loads;
  try {
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    try {
      if(grid.channel) {
        if(context.outlet?.key!==key){
          const code=flowShader(rates,extended,face,variant);
          const pipeline=await device.createComputePipelineAsync({
            layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
            compute:{module:device.createShaderModule({code}),entryPoint:'outlet'},
          });
          context.outlet={key,pipeline};
        }
        outlet=context.outlet.pipeline;
      }
      const a = allocate(initial.byteLength, B.STORAGE, initial);
      const b = allocate(initial.byteLength, B.STORAGE);
      const ids = allocate(dispatch.links.byteLength, B.STORAGE, dispatch.links);
      field = allocate(n*16, B.STORAGE | B.COPY_SRC);
      fault = allocate(4, B.STORAGE | B.COPY_SRC);
      defaultStaging = allocate(n*16+header, B.COPY_DST | B.MAP_READ);
      const constants = allocate(params.byteLength, B.UNIFORM, params);
      populations = [a,b];
      if(massSpec)mass=await massSpec.create(device,allocate,populations,ids,initial);
      if(data) loads=await gpuLoads(context,allocate,populations,data,accumulation,loadStride,variant,plan.reference);
      if(deltaField && !context.deltaReduce) context.deltaReduce=await reducers(device,true);
      let pipelines=deltaField?context.deltaReduce:context.reduce;
      if(config.compensated){
        const id=deltaField?'deltaCompensated':'compensated';
        pipelines=context[id]??=await reducers(device,deltaField,true);
      }
      reduce = reduction({device,reduce:pipelines},allocate,n,field,constants,grid.active);
      groups = [[a, b], [b, a]].map(pair => device.createBindGroup({
        layout, entries: [...pair, ids, field, constants, fault].map((buffer, binding) =>
          ({ binding, resource: binding === 4 ? { buffer, size: 32 } : { buffer } })),
      }));
      await timed(device.queue.onSubmittedWorkDone(), 3000);
    } finally {
      const errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
      checkAllocation(errors,context.failed);
    }
  } catch (error) {
    dispose();
    throw error;
  }

  function encodeStep(pass,step,indirect) {
    mass?.encode(pass,step);
    if(step>=config.ramp) loads?.encode(pass,step);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,groups[step%2],[step*stride]);
    if(indirect)pass.dispatchWorkgroupsIndirect(indirect,0);
    else pass.dispatchWorkgroups(Math.ceil(dispatch.count/workgroupSize));
    if(grid.channel) {
      pass.setPipeline(outlet);
      pass.setBindGroup(0,groups[step%2],[step*stride]);
      pass.dispatchWorkgroups(Math.ceil(grid.ny/128));
    }
  }

  function copy(encoder,inspect,display,staging=defaultStaging) {
    encoder.copyBufferToBuffer(fault,0,staging,0,4);
    if (inspect) encoder.copyBufferToBuffer(reduce.stats,0,staging,4,16);
    if (inspect) mass?.copy(encoder,staging,budget.inspect);
    if (inspect) loads?.copy(encoder,staging);
    if (display) encoder.copyBufferToBuffer(field,0,staging,header,n*16);
  }

  async function read(inspect,display,staging=defaultStaging) {
    const length = display ? n*16+header : header;
    await timed(staging.mapAsync(GPUMapMode.READ,0,length),3000);
    try {
      if (context.failed) throw Error(context.failed);
      const raw = staging.getMappedRange(0,length);
      const flag = new Uint32Array(raw,0,1)[0];
      if (flag&8)throw new NumericError('계면 보정 후 음수 또는 비유한 분포');
      if (flag&4)throw new NumericError('보존형 반사 후 음수 또는 비유한 분포');
      if (flag) throw new NumericError(flag & 1 ? '격자 밀도 오류' : '국소 마하수 한계 0.25 초과');
      if (inspect) mass?.read(raw,budget.inspect);
      if (inspect) loads?.read(raw);
      if (display) {
        const values = new Float32Array(raw,header);
        for (let k=0;k<n;k++) {
          if(deltaField) deltaRho[k]=values[4*k];
          rho[k]=deltaField?1+values[4*k]:values[4*k];
          velocity[3*k]=values[4*k+1];
          velocity[3*k+1]=values[4*k+2];
          velocity[3*k+2]=values[4*k+3];
        }
      }
      if (inspect) return Array.from(new Float32Array(raw,4,4));
    } finally {
      staging.unmap();
    }
  }

  async function advance(from,to,inspect=false,display=true) {
    if (context.failed) throw Error(context.failed);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    for (let step=from;step<to;step++) encodeStep(pass,step);
    if (inspect){reduce.encode(pass);mass?.inspect(pass);}
    pass.end();
    copy(encoder,inspect,display);
    device.queue.submit([encoder.finish()]);
    const sums = await read(inspect,display);
    if (sums) return metrics(sums);
  }

  return { grid, rho, deltaRho, velocity, conditions, wallResources, takeLoads:loads?.take, check:createCheck(rho,velocity,ends), advance, dispose,
    dispatchCount:dispatch.count, allocatedBytes, massBalance:mass?.massBalance, stagingBytes:n*16+header, header, encodeStep, copy, read, reduce, populations, field, fault,
    readField:()=>advance(0,0,false,true) };
}
