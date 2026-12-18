// 온도와 압력 예제의 표면 확산을 명시적으로 적분하고 클릭 위치를 보간한다.
export const metrics = {
  temperature: { label: '온도', unit: '°C', base: 20, peak: 80, D: 1.2e-5, beta: 0.003, speed: 30 },
  pressureDemo: { label: '압력 분포 예제', unit: 'bar', base: 1, peak: 5, D: 2e-4, beta: 0.05, speed: 5 },
};

function stencil({ ns, nphi }, u, v) {
  const x = Math.max(0, Math.min(ns - 1, u * ns - 0.5));
  const y = (v - Math.floor(v)) * nphi - 0.5;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const result = [];
  for (const [row, a] of [[i, 1 - (x - i)], [i + 1, x - i]]) {
    for (const [col, b] of [[j, 1 - (y - j)], [j + 1, y - j]]) {
      if (a * b > 0) result.push([row * nphi + (col + nphi) % nphi, a * b]);
    }
  }
  return result;
}

export function sample(grid, values, u, v) {
  return stencil(grid, u, v).reduce((sum, [k, w]) => sum + values[k] * w, 0);
}

export function createField(grid, { D, beta, base, peak }) {
  const { neighbors, weights, ns, nphi, maxWeight } = grid;
  const dt = Math.min(0.25, 0.9 / (D * maxWeight + beta));
  let values = new Float64Array(ns * nphi).fill(base);
  let next = new Float64Array(values.length);
  let pins = [];
  let time = 0;
  function reset() {
    pins = [];
    time = 0;
    values.fill(base);
  }
  function source(u, v) {
    reset();
    pins = stencil(grid, u, v).map(([index]) => index);
    for (const k of pins) values[k] = peak;
  }
  function step(limit = dt) {
    const delta = Math.min(limit, dt);
    for (let k = 0; k < values.length; k++) {
      const q = values[k];
      let flux = 0;
      for (let j = 4 * k; j < 4 * k + 4; j++) flux += weights[j] * (values[neighbors[j]] - q);
      next[k] = q + delta * (D * flux - beta * (q - base));
    }
    for (const k of pins) next[k] = peak;
    [values, next] = [next, values];
    time += delta;
  }
  return { source, reset, step, get time() { return time; }, get values() { return values; } };
}
