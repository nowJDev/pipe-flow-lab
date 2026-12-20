// 선택한 배관 필드의 시계만 전진시키고 화면에 별도 스냅샷을 보낸다.
import { solvePreset } from './transport.js';
import { makeGrid } from './geometry.js';
import { createField, createFullField, inspectPipe, metrics } from './solver.js';

let jobId, grid, fields, active, timer, last;
const pool = [];

function send(field) {
  const state=fields[field];
  const { solver, revision, lag, speed, config, source, mode } = state;
  const recycled=pool.pop();
  const values=recycled?.length===solver.values.length?recycled:new Float32Array(solver.values.length);
  values.set(solver.values);
  const checks=inspectPipe(grid,solver,config,source,values);
  if(!checks.finite)throw Error('배관 계산에서 유한하지 않은 값이 검출되었습니다.');
  const axis=state.sentAxis?undefined:solver.axis;
  state.sentAxis=true;
  postMessage({ type: 'pipeSnapshot', jobId, field, revision, mode, values, checks,
    axis, axisRevision:revision, rows:values.length/grid.nphi,
    simulationTimeS: solver.time, done: Boolean(solver.done), delayed: lag > speed * 0.25 }, [values.buffer]);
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
      state.lag += (now - last) * state.speed / 1000;
      const target = state.solver.time + state.lag;
      while (!state.solver.done && state.solver.time < target && performance.now() - now < 40) {
        state.solver.step(target - state.solver.time);
      }
      state.lag = state.solver.done ? 0 : target - state.solver.time;
      send(active);
      if (state.solver.done) return stop();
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
      fields = {};
      postMessage({ type: 'geometryReady', jobId, lengthM: grid.length });
    } else if (data.jobId === jobId) {
      if (type === 'transport') {
        let result;
        try { result=solvePreset(data.presetId,data.inlet,grid.ns); }
        catch (error) { result={reason:error.message,stations:[]}; }
        postMessage({type:'transportResult',jobId,revision,result});
      }
      if (type === 'recycle') pool.push(new Float32Array(data.buffer));
      if (type === 'setSource' || type === 'reset') {
        if (active === field) stop();
        delete fields[field];
        if (type === 'reset') return;
        const { mode, base, peak, reach, rate } = data.settings;
        const config = { ...metrics[field], base, peak, reach };
        const full = mode === 'full';
        const solver = full ? createFullField(grid, config) : createField(grid, config);
        fields[field] = { solver, revision, mode, config, source:{u:data.u,v:data.v},
          lag: 0, speed: rate * (full ? 1 : config.speed) };
        solver.source(data.u, data.v);
        send(field);
      }
      if (type === 'setRunning') {
        stop();
        active = field;
        if (data.running && data.visible && fields[field] && !fields[field].solver.done) tick();
      }
    }
  } catch (error) { fail(error); }
};
