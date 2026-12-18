// 선택한 배관 필드의 시계만 전진시키고 화면에 별도 스냅샷을 보낸다.
import { makeGrid } from './geometry.js';
import { createField, metrics } from './solver.js';

let jobId, grid, fields, active, timer, last;
const pool = [];

function send(field) {
  const { solver, revision, lag } = fields[field];
  const values = pool.pop() ?? new Float32Array(solver.values.length);
  values.set(solver.values);
  postMessage({ type: 'pipeSnapshot', jobId, field, revision, values,
    simulationTimeS: solver.time, delayed: lag > metrics[field].speed * 0.25 }, [values.buffer]);
}

function stop() {
  clearTimeout(timer);
  last = undefined;
}

function fail(error) {
  stop();
  postMessage({ type: 'error', jobId, message: error.message });
}

function tick() {
  try {
    const now = performance.now();
    const state = fields[active];
    if (last !== undefined) {
      state.lag += (now - last) * metrics[active].speed / 1000;
      const target = state.solver.time + state.lag;
      while (state.solver.time < target && performance.now() - now < 40) {
        state.solver.step(target - state.solver.time);
      }
      state.lag = target - state.solver.time;
      send(active);
    }
    last = now;
    timer = setTimeout(tick, Math.ceil(1000 / 15 - (performance.now() - now)));
  } catch (error) { fail(error); }
}

self.onmessage = ({ data }) => {
  try {
    const { type, field, revision } = data;
    if (type === 'configure') {
      stop();
      jobId = data.jobId;
      pool.length = 0;
      grid = makeGrid(data.presetId, data.ns, data.nphi);
      fields = Object.fromEntries(Object.entries(metrics).map(([key, config]) =>
        [key, { solver: createField(grid, config), revision: 0, lag: 0 }]));
      postMessage({ type: 'geometryReady', jobId, lengthM: grid.length });
    } else if (data.jobId === jobId) {
      if (type === 'recycle') pool.push(new Float32Array(data.buffer));
      if (type === 'setSource' || type === 'reset') {
        const state = fields[field];
        state.revision = revision;
        state.lag = 0;
        if (type === 'reset') state.solver.reset();
        else state.solver.source(data.u, data.v);
        send(field);
      }
      if (type === 'setRunning') {
        stop();
        active = field;
        if (data.running && data.visible) tick();
      }
    }
  } catch (error) { fail(error); }
};
