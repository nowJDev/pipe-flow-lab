// 장치별 파이프라인을 준비하고 한 번에 한 묶음만 제출한 뒤 유동장을 읽는다.
import { planLinks, createCheck, weights, U } from './lbm.js';
import { allows } from './policy.js';
import { wgsl } from './shader.js';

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

export async function connect() {
  if (!self.isSecureContext || !navigator.gpu) throw Error('이 환경에서 WebGPU를 사용할 수 없습니다.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter || !allows(adapter.limits, 8)) throw Error('기본 격자를 지원하는 GPU가 없습니다.');
  const device = await adapter.requestDevice();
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
    const l = device.limits;
    context.limits = [l.maxBufferSize, l.maxStorageBufferBindingSize, l.maxStorageBuffersPerShaderStage,
      l.maxComputeWorkgroupsPerDimension, l.maxComputeInvocationsPerWorkgroup, l.maxComputeWorkgroupSizeX].join('/');
    return context;
  } catch (error) {
    device.destroy();
    throw error;
  }
}

function uniforms({ D, size, nx }, { maxSteps, ramp }, stride) {
  const values = new Float32Array(maxSteps * stride);
  const uint = new Uint32Array(values.buffer);
  let last = 0;
  for (let i = 0; i < maxSteps; i++) {
    const offset = stride * i;
    const target = U * (1 - Math.cos(Math.PI * Math.min((i + 1) / ramp, 1))) / 2;
    values[offset] = target;
    values[offset+1] = target - last;
    values[offset+2] = 1 / (0.5 + 3 * U * D / 30);
    uint[offset+3] = nx;
    uint[offset+4] = size;
    last = target;
  }
  return values;
}

export async function gpuLattice(context, grid, config) {
  const { device, layout, pipeline } = context;
  const { size: n, D } = grid;
  if (!allows(device.limits, D)) throw Error('격자가 GPU 한도를 초과합니다.');
  const B = GPUBufferUsage;
  const buffers = [];
  const dispose = () => buffers.forEach(buffer => buffer.destroy());
  function allocate(size, usage, data) {
    const buffer = device.createBuffer({ size, usage: usage | (data ? B.COPY_DST : 0) });
    buffers.push(buffer);
    if (data) device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  const { links, ends } = planLinks(grid, true);
  const initial = new Float32Array(19*n);
  weights.forEach((weight, i) => initial.fill(weight, i*n, (i+1)*n));
  const stride = Math.max(32, device.limits.minUniformBufferOffsetAlignment);
  const params = uniforms(grid, config, stride / 4);
  const rho = new Float32Array(n).fill(1);
  const velocity = new Float32Array(3*n);
  let field, staging, fault, groups;
  try {
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    try {
      const a = allocate(initial.byteLength, B.STORAGE, initial);
      const b = allocate(initial.byteLength, B.STORAGE);
      const ids = allocate(links.byteLength, B.STORAGE, links);
      field = allocate(n*16, B.STORAGE | B.COPY_SRC);
      fault = allocate(4, B.STORAGE | B.COPY_SRC);
      staging = allocate(n*16+4, B.COPY_DST | B.MAP_READ);
      const constants = allocate(params.byteLength, B.UNIFORM, params);
      groups = [[a, b], [b, a]].map(pair => device.createBindGroup({
        layout, entries: [...pair, ids, field, constants, fault].map((buffer, binding) =>
          ({ binding, resource: binding === 4 ? { buffer, size: 32 } : { buffer } })),
      }));
      await timed(device.queue.onSubmittedWorkDone(), 3000);
    } finally {
      const errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
      if (errors.some(Boolean) || context.failed) throw Error(context.failed || 'GPU 메모리 준비 실패');
    }
  } catch (error) {
    dispose();
    throw error;
  }

  async function advance(from, to) {
    if (context.failed) throw Error(context.failed);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    for (let step = from; step < to; step++) {
      pass.setBindGroup(0, groups[step % 2], [step * stride]);
      pass.dispatchWorkgroups(Math.ceil(n / 128));
    }
    pass.end();
    encoder.copyBufferToBuffer(field, 0, staging, 0, n*16);
    encoder.copyBufferToBuffer(fault, 0, staging, n*16, 4);
    device.queue.submit([encoder.finish()]);
    await timed(staging.mapAsync(GPUMapMode.READ), 3000);
    try {
      if (context.failed) throw Error(context.failed);
      const raw = staging.getMappedRange();
      const flag = new Uint32Array(raw, n*16, 1)[0];
      if (flag) throw new NumericError(flag & 1 ? '격자 밀도 오류' : '국소 마하수 한계 0.25 초과');
      const values = new Float32Array(raw);
      for (let k = 0; k < n; k++) {
        rho[k] = values[4*k];
        velocity[3*k] = values[4*k+1];
        velocity[3*k+1] = values[4*k+2];
        velocity[3*k+2] = values[4*k+3];
      }
    } finally {
      staging.unmap();
    }
  }
  return { grid, rho, velocity, check: createCheck(rho, velocity, ends), advance, dispose };
}
