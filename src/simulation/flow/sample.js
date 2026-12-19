// 유체 셀의 밀도와 속도를 보간해 표면 압력계수와 중점법 유선을 추출한다.
import { U } from './lbm.js';

function interpolate(grid, data, point, channels) {
  const [x, y, z] = point;
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z);
  const result = Array(channels).fill(0);
  let total = 0;
  for (let i = a; i <= a + 1; i++) {
    for (let j = b; j <= b + 1; j++) {
      for (let k = c; k <= c + 1; k++) {
        if (!grid.inside(i, j, k)) continue;
        const index = grid.index(i, j, k);
        if (grid.solid[index]) continue;
        const w = (1 - Math.abs(i - x)) * (1 - Math.abs(j - y)) * (1 - Math.abs(k - z));
        total += w;
        for (let d = 0; d < channels; d++) result[d] += w * data[index * channels + d];
      }
    }
  }
  return total >= 0.5 ? result.map(v => v / total) : null;
}

export function surface({ grid, rho }, geometry, pool = {}) {
  const { position, normal } = geometry.attributes;
  const Cp = pool.Cp ?? new Float32Array(position.count);
  const surfaceValid = pool.surfaceValid ?? new Uint8Array(position.count);
  surfaceValid.fill(0);
  Cp.fill(0);
  const { exposed } = geometry.userData;
  let valid = 0, saturated = 0, buried = 0;
  for (let i = 0; i < position.count; i++) {
    if (exposed && !exposed[i]) { buried++; continue; }
    const p = grid.local(position.getX(i), position.getY(i), position.getZ(i));
    const n = grid.basis.local(normal.getX(i), normal.getY(i), normal.getZ(i));
    for (const distance of [0.75, 1.25, 2, 2.5]) {
      const density = interpolate(grid, rho, p.map((x, d) => x + distance * n[d]), 1);
      if (!density) continue;
      Cp[i] = 2 * (density[0] - 1) / (3 * U ** 2);
      if (Math.abs(Cp[i]) > 2) saturated++;
      valid++;
      surfaceValid[i] = 1;
      break;
    }
  }
  const total = position.count;
  if (total === buried) throw Error('노출된 표면이 없습니다.');
  return { Cp, surfaceValid, diagnostics: { total, buried, exposed: total-buried, valid,
    coverage: valid / (total-buried), saturated, thin: grid.thin } };
}

// 한 스텝이 0.5셀 이내이므로 각 축에서 격자면을 최대 한 번만 지난다.
function clearSegment(grid, p, q) {
  if (!grid.fluid(q)) return false;
  const times = [0, 1];
  for (let i = 0; i < 3; i++) {
    const a = Math.round(p[i]), b = Math.round(q[i]);
    if (a !== b) times.push(((a + b) / 2 - p[i]) / (q[i] - p[i]));
  }
  if (times.length < 4) return true;
  times.sort((a, b) => a - b);
  return times.slice(1).every((t, j) => grid.fluid(p.map((x, i) => x + (q[i] - x) * (t + times[j]) / 2)));
}

export function streamlines({ grid, velocity }, pool = {}) {
  const offsets = pool.lineOffsets ?? new Uint32Array(37);
  const points = pool.linePositions ?? new Float32Array(36 * 640 * 3);
  let count = 0, line = 0;
  const direction = p => {
    const u = interpolate(grid, velocity, p, 3);
    if (!u) return;
    const speed = Math.hypot(...u);
    if (speed >= 1e-4) return u.map(v => v / speed);
  };
  const seed = i => 2 * grid.D - 0.5 + (i - 2.5) * grid.D * 0.34;
  for (let j = 0; j < 6; j++) {
    for (let k = 0; k < 6; k++) {
      offsets[line++] = count;
      let p = [1, seed(j), seed(k)];
      for (let step = 0; step < 640; step++) {
        points.set(grid.world(...p), 3 * count++);
        const a = direction(p);
        if (!a) break;
        const mid = p.map((v, i) => v + 0.25 * a[i]);
        if (!grid.fluid(mid)) break;
        const b = direction(mid);
        if (!b) break;
        const q = p.map((v, i) => v + 0.5 * b[i]);
        if (!clearSegment(grid, p, q)) break;
        p = q;
      }
    }
  }
  offsets[line] = count;
  return { linePositions: points, lineOffsets: offsets };
}
