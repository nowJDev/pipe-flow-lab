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

export const fullDuration = 4;

// 고정 경계 1과 0 사이의 1차원 열방정식 해. 선형 정상해에 과도항을 더한다.
function axialProfile(x, tau) {
  if (x >= 1) return 0;
  if (x <= 0) return 1;
  let q = 1 - x;
  for (let n = 1; ; n++) {
    const k = n * Math.PI;
    const decay = Math.exp(-k * k * tau);
    if (decay < 1e-10) break;
    q -= 2 * Math.sin(k * x) * decay / k;
  }
  return Math.max(0, Math.min(1, q));
}

// 호길이 기준으로 클릭의 양쪽을 분리하고 둘레 방향의 국소 차이를 표시한다.
export function createFullField(grid, { base, peak, reach = 1 }) {
  const { ns, nphi, length } = grid;
  const values = new Float64Array(ns * nphi);
  const angular = new Float64Array(nphi);
  let time, center, left, right, pins;
  function reset() {
    time = 0;
    pins = [];
    values.fill(base);
  }
  function source(u, v) {
    reset();
    center = length * u;
    left = center * reach;
    right = (length - center) * reach;
    for (let j = 0; j < nphi; j++) {
      angular[j] = Math.sin(Math.PI * ((j + 0.5) / nphi - v)) ** 2;
    }
    pins = stencil(grid, u, v).map(([index]) => index);
    for (const k of pins) values[k] = peak;
  }
  function step(delta) {
    if (!pins.length || delta <= 0) return;
    time = Math.min(time + delta, fullDuration);
    const progress = time / fullDuration;
    // 두 구간은 같은 확산계수를 사용하고 긴 쪽을 기준으로 표시 시간을 정규화한다.
    const tau = time === fullDuration ? Infinity : Math.max(1e-5, 1.2 * progress ** 2.5);
    const contrast = 0.12 + 0.88 * Math.exp(-12 * progress);
    for (let i = 0; i < ns; i++) {
      // 양 끝 셀은 경계값을 표시한다. 끝에 소스를 놓은 경우에는 소스가 우선이다.
      const position = i === 0 ? 0 : i === ns - 1 ? length : length * (i + 0.5) / ns;
      const distance = position - center;
      const span = distance < 0 ? left : right;
      const q = distance === 0 ? 1
        : axialProfile(Math.abs(distance) / span, tau * (Math.max(left, right) / span) ** 2);
      const variation = contrast * q ** 5;
      for (let j = 0; j < nphi; j++) {
        values[i * nphi + j] = base + (peak - base) * (q - variation * angular[j]);
      }
    }
    for (const k of pins) values[k] = peak;
  }
  reset();
  return { values, source, step, reset, get time() { return time; }, get done() { return time === fullDuration; } };
}
