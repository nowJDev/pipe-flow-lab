// 장치 측정과 계산을 직렬화하고 최신 작업의 외피·유선만 화면으로 보낸다.
import { domain } from './domain.js';
import { modelGeometry } from './models.js';
import { lattice } from './lbm.js';
import { surface, streamlines } from './sample.js';
import { connect, gpuLattice, timed, NumericError } from './webgpu.js';
import { settings, levels, choose, allows, validProfile, version } from './policy.js';

const now = () => performance.now();
const channel = new MessageChannel();
const yieldTask = () => new Promise(resolve => {
  channel.port1.onmessage = resolve;
  channel.port2.postMessage(0);
});
let current, gpu, queue = Promise.resolve();
const cancelled = Symbol('취소');
const send = (job, type, payload) => {
  if (job === current) postMessage({ jobId: job.jobId, type, ...payload });
};

async function ready(job) {
  while (current === job && !job.visible) await new Promise(resolve => { job.resume = resolve; });
  if (current !== job) throw cancelled;
}

async function measure(job, key, deadline) {
  const start = now();
  const config = settings(key === 'cpu' ? 'basic' : key);
  const grid = domain('sphere', 270, config.D);
  const sim = key === 'cpu' ? lattice(grid) : await gpuLattice(gpu, grid, config);
  try {
    const setup = now() - start;
    const samples = [];
    const { period, maxSteps } = config;
    for (let block = 0; block < 4; block++) {
      if (current !== job) throw cancelled;
      if (job.interrupted || now() >= deadline) return;
      const t = now();
      if (sim.advance) await sim.advance(block * period, (block + 1) * period);
      else for (let i = 0; i < period; i++) {
        try { sim.step(); } catch (error) { throw new NumericError(error.message); }
        if (now() > deadline) return;
      }
      const check = sim.check();
      if (!Number.isFinite(check.residual + check.fluxImbalance)) throw new NumericError('측정 중 유동장 수치 오류');
      if (block) samples.push(now() - t);
      await yieldTask();
      if (current !== job) throw cancelled;
      if (job.interrupted || now() > deadline) return;
    }
    const geo = modelGeometry('sphere');
    const t = now();
    const { Cp, surfaceValid } = surface(sim, geo);
    const { linePositions, lineOffsets } = streamlines(sim);
    const arrays = [Cp, surfaceValid, linePositions, lineOffsets];
    structuredClone(arrays, { transfer: arrays.map(a => a.buffer) });
    const display = now() - t;
    if (now() <= deadline) return setup + Math.ceil(maxSteps / period) * samples.sort((a,b) => a-b)[1] + 13 * display;
  } finally {
    sim.dispose?.();
  }
}

async function select(job) {
  const { requestedBackend: backend, requestedQuality: quality, cachedProfile } = job;
  if (job.recovery || backend === 'cpu') return { target: 'cpu', reason: '' };
  const automatic = quality === 'auto' || (backend === 'auto' && quality === 'basic');
  const deadline = now() + 1500;
  try {
    if (gpu?.failed && !job.remeasure) {
      return { target: 'cpu', reason: gpu.failed, unavailable: true };
    }
    if (!gpu || job.remeasure) {
      gpu?.device.destroy();
      gpu = null;
      gpu = await timed(connect(), automatic ? 1500 : 5000, late => late.device.destroy());
      await ready(job);
    }
    if (!automatic && !job.remeasure) return { target: quality };
    if (!job.remeasure && validProfile(cachedProfile, gpu.limits)
      && (backend === 'webgpu' || cachedProfile.times.cpu)) {
      return { target: choose(backend, quality, cachedProfile.times), reason: '저장된 측정값 적용' };
    }
    const times = {};
    job.interrupted = false;
    const candidates = backend === 'auto' ? ['cpu', 'basic', 'medium', 'high'] : Object.keys(levels);
    for (const key of candidates) {
      if (now() >= deadline || (key !== 'cpu' && !allows(gpu.device.limits, levels[key]))) break;
      send(job, 'measuring', { stage: key });
      let cost;
      try {
        cost = await measure(job, key, deadline);
      } catch (error) {
        if (error === cancelled || error instanceof NumericError || !times.basic || gpu.failed) throw error;
        break;
      }
      await ready(job);
      if (!cost || job.interrupted) break;
      times[key] = cost;
      if (key !== 'cpu' && cost > 3000) break;
    }
    if (gpu.failed) return { target: 'cpu', reason: gpu.failed, unavailable: true };
    if (!times.basic || job.interrupted) {
      if (!automatic) return { target: quality, reason: '측정 중단 · 요청 품질 적용' };
      return { target: backend === 'webgpu' ? 'basic' : 'cpu', reason: '측정 중단 · 기본 품질 적용' };
    }
    const target = choose(backend, quality, times);
    return { target, reason: target === 'cpu' ? 'GPU 예상 단축률 20% 미만' : '성능 측정 완료',
      profile: { times, limits: gpu.limits, version, time: Date.now() } };
  } catch (error) {
    if (error === cancelled || error instanceof NumericError) throw error;
    return { target: 'cpu', reason: 'WebGPU 준비 실패 · CPU로 계산합니다.', unavailable: true };
  }
}

async function prepare(job, choice) {
  const keys = Object.keys(levels);
  for (let i = keys.indexOf(choice.target); i >= 0; i--) {
    const quality = keys[i];
    const config = settings(quality);
    if (!gpu.failed && allows(gpu.device.limits, config.D)) {
      const grid = domain(job.modelId, job.airFromDeg, config.D);
      try {
        const sim = await gpuLattice(gpu, grid, config);
        return { sim, config, quality, backend: 'webgpu' };
      } catch {
        await ready(job);
      }
    }
    choice.reason = gpu.failed || 'GPU 한도 또는 메모리 부족 · 하위 품질 적용';
    choice.profile = undefined;
    choice.invalidate = true;
  }
  if (choice.target !== 'cpu') choice.unavailable = true;
  return { sim: lattice(domain(job.modelId, job.airFromDeg)), config: settings('basic'), quality: 'basic', backend: 'cpu' };
}

async function solve(job) {
  await ready(job);
  const choice = await select(job);
  await ready(job);
  const { sim, config, quality, backend } = await prepare(job, choice);
  try {
    await ready(job);
    const { nx, ny, nz } = sim.grid;
    const { maxSteps, ramp, period, D } = config;
    const { reason, profile, unavailable, invalidate } = choice;
    send(job, 'selected', { backend, quality, nx, ny, nz, maxSteps, reason, profile, unavailable, invalidate });
    const geometry = modelGeometry(job.modelId);
    let elapsedMs = 0, steps = 0, passes = 0, check;
    let nextCheck = maxSteps % period || period;
    let preview = 6 * D;
    while (steps < maxSteps) {
      await ready(job);
      const t = now();
      const to = sim.advance ? Math.min(nextCheck, preview) : steps + 1;
      if (sim.advance) {
        try { await sim.advance(steps, to); }
        catch (error) {
          if (error instanceof NumericError) throw error;
          gpu.device.destroy();
          gpu = null;
          send(job, 'error', { code: 'gpu', recoverable: true, message: 'GPU 작업 중단' });
          return;
        }
      } else sim.step();
      elapsedMs += now() - t;
      await ready(job);
      steps = to;
      const stamp = now();
      const inspect = steps === nextCheck;
      if (inspect) {
        nextCheck += period;
        check = sim.check();
        if (!Number.isFinite(check.residual + check.fluxImbalance)) throw new RangeError('유동장 수치 오류');
        passes = steps >= ramp + period && check.residual <= 0.001 && check.fluxImbalance <= 0.03 ? passes+1 : 0;
      }
      const done = passes >= 3 || steps === maxSteps;
      const status = steps < ramp ? 'initializing' : passes >= 3 ? 'converged' : done ? 'limit' : 'running';
      if (steps === preview || done) {
        preview = (Math.floor(steps / (20*D)) + 1) * 20*D;
        const pool = job.pool.pop();
        const { Cp, surfaceValid, diagnostics } = surface(sim, geometry, pool);
        const { linePositions, lineOffsets } = streamlines(sim, pool);
        elapsedMs += now() - stamp;
        postMessage({ type: 'flowSnapshot', jobId: job.jobId, status, steps, maxSteps, elapsedMs,
          Cp, surfaceValid, linePositions, lineOffsets, diagnostics, ...check },
        [Cp.buffer, surfaceValid.buffer, linePositions.buffer, lineOffsets.buffer]);
      } else if (inspect) {
        elapsedMs += now() - stamp;
        send(job, 'progress', { stage: status, steps, maxSteps, elapsedMs, ...check });
      }
      if (done) return;
      await yieldTask();
    }
  } finally {
    sim.dispose?.();
  }
}

self.onmessage = ({ data }) => {
  const { jobId, type } = data;
  if (type === 'start') {
    current?.resume?.();
    const job = current = { ...data, pool: [] };
    queue = queue.then(() => solve(job)).catch(error => {
      if (error !== cancelled) send(job, 'error', { code: 'solver', message: error.message, recoverable: false });
    }).finally(() => { if (current === job) current = null; });
  } else if (current?.jobId === jobId) {
    if (type === 'cancel') {
      current.resume?.();
      current = null;
    } else if (type === 'setVisible') {
      current.visible = data.visible;
      if (!data.visible) current.interrupted = true;
      else current.resume?.();
    } else if (type === 'recycle') current.pool.push(data.arrays);
  }
};
