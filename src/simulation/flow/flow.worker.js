// 한 스텝마다 제어 메시지를 받고 현재 작업의 표면과 유선을 함께 발행한다.
import { domain } from './domain.js';
import { modelGeometry } from './models.js';
import { lattice, rampSteps } from './lbm.js';
import { surface, streamlines } from './sample.js';

const maxSteps = 1800;
const channel = new MessageChannel();
let job;
let pending = false;

function schedule() {
  if (!job?.visible || pending || job.done) return;
  pending = true;
  channel.port2.postMessage(0);
}

function fail(jobId, error) {
  job = null;
  postMessage({ type: 'error', jobId, message: error.message });
}

channel.port1.onmessage = () => {
  pending = false;
  if (!job?.visible || job.done) return;
  const { jobId, sim, geometry } = job;
  try {
    sim.step();
    const steps = ++job.steps;
    // 마지막 표시값도 종료 스텝과 직전 32스텝 차이를 사용한다.
    if ((maxSteps - steps) % 32 === 0) {
      const check = sim.check();
      job.check = check;
      job.passes = steps >= rampSteps + 32 && check.residual <= 0.001
        && check.fluxImbalance <= 0.03 ? job.passes + 1 : 0;
      postMessage({ type: 'progress', jobId, steps, maxSteps, ...check });
    }
    job.done = job.passes >= 3 || steps >= maxSteps;
    if (steps === 48 || steps % 160 === 0 || job.done) {
      const pool = job.pool.pop();
      const { Cp, surfaceValid, diagnostics } = surface(sim, geometry, pool);
      const { linePositions, lineOffsets } = streamlines(sim, pool);
      const status = steps < rampSteps ? 'initializing'
        : job.passes >= 3 ? 'converged' : job.done ? 'limit' : 'running';
      postMessage({ type: 'flowSnapshot', jobId, status, steps, maxSteps,
        Cp, surfaceValid, linePositions, lineOffsets, diagnostics, ...job.check },
      [Cp.buffer, surfaceValid.buffer, linePositions.buffer, lineOffsets.buffer]);
    }
    if (job.done) {
      job.sim = null;
      job.geometry = null;
      job.pool = [];
    }
    schedule();
  } catch (error) { fail(jobId, error); }
};

self.onmessage = ({ data }) => {
  const { jobId, type } = data;
  try {
    if (type === 'start') {
      const grid = domain(data.modelId, data.airFromDeg);
      job = { jobId, sim: lattice(grid), geometry: modelGeometry(data.modelId),
        steps: 0, passes: 0, visible: data.visible, pool: [] };
    } else if (jobId === job?.jobId) {
      if (type === 'cancel') job = null;
      if (type === 'setVisible') job.visible = data.visible;
      if (type === 'recycle' && !job.done) job.pool.push(data.arrays);
    }
    schedule();
  } catch (error) { fail(jobId, error); }
};
