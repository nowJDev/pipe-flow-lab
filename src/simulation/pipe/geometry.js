// 호길이 기준 중심선과 평행이동 단면을 생성하고 유한체적 면 계수를 만든다.
import { Vector3, Quaternion } from 'three';

export const radius = 0.04;
const turn = 2 * Math.PI;

function elbowPath() {
  const corners = [[-1.5, -0.45], [-0.8, -0.45], [-0.8, 0.55], [0.45, 0.55],
    [0.45, -0.35], [1.5, -0.35]].map(([x, y]) => new Vector3(x, y, 0));
  const r = 0.16;
  const parts = [];
  let length = 0;
  function append(size, point) {
    parts.push({ start: length, end: length + size, point });
    length += size;
  }
  function line(a, b) {
    append(a.distanceTo(b), t => a.clone().lerp(b, t));
  }
  let start = corners[0];
  for (let i = 1; i < corners.length - 1; i++) {
    const c = corners[i];
    const before = corners[i - 1].clone().sub(c).setLength(r);
    const after = corners[i + 1].clone().sub(c).setLength(r);
    line(start, c.clone().add(before));
    const center = c.clone().add(before).add(after);
    append(r * Math.PI / 2, t => center.clone()
      .addScaledVector(after, -Math.cos(t * Math.PI / 2))
      .addScaledVector(before, -Math.sin(t * Math.PI / 2)));
    start = c.clone().add(after);
  }
  line(start, corners.at(-1));
  return { length, point(t) {
    const s = t * length;
    const part = parts.find(p => s <= p.end) ?? parts.at(-1);
    return part.point((s - part.start) / (part.end - part.start));
  } };
}

export function makePath(id, count = 256) {
  const { length, point } = {
    straight: { length: 3, point: t => new Vector3(3 * (t - 0.5), 0, 0) },
    elbow: id === 'elbow' && elbowPath(),
    coil: { length: Math.hypot(0.42, 0.8 * turn),
      point: t => new Vector3(0.42 * (t - 0.5), 0.40 * Math.cos(2 * turn * t), 0.40 * Math.sin(2 * turn * t)) },
  }[id];
  const frames = [];
  const rotation = new Quaternion();
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const T = point(t + 1e-6).sub(point(t - 1e-6)).normalize();
    const prev = frames.at(-1);
    if (prev && prev.T.dot(T) < -0.95) return makePath(id, count * 2);
    const N = prev ? prev.N.clone().applyQuaternion(rotation.setFromUnitVectors(prev.T, T))
      : new Vector3(0, 1, 0).addScaledVector(T, -T.y).normalize();
    frames.push({ center: point(t), T, N, B: T.clone().cross(N) });
  }
  return { length, frames };
}

export function makeGrid(id, ns = 128, nphi = 64) {
  const { frames, length } = makePath(id, 2 * ns);
  const ds = length / ns;
  const arc = turn * radius / nphi;
  const size = ns * nphi;
  const area = new Float64Array(size);
  const neighbors = new Int32Array(size * 4);
  const weights = new Float64Array(size * 4);
  const h = new Float64Array(size);
  for (let i = 0; i < ns; i++) {
    const { N, B } = frames[2 * i + 1];
    const curvature = frames[2 * i + 2].T.clone().sub(frames[2 * i].T).divideScalar(ds);
    for (let j = 0; j < nphi; j++) {
      const k = i * nphi + j;
      const phi = turn * (j + 0.5) / nphi;
      h[k] = 1 - radius * (curvature.dot(N) * Math.cos(phi) + curvature.dot(B) * Math.sin(phi));
      if (h[k] < 0.5) throw Error('배관 굽힘 반경을 확인하세요.');
      area[k] = ds * arc * h[k];
    }
  }
  function connect(a, b, slot, conductance) {
    neighbors[4 * a + slot] = b;
    neighbors[4 * b + slot + 1] = a;
    weights[4 * a + slot] = conductance / area[a];
    weights[4 * b + slot + 1] = conductance / area[b];
  }
  let maxWeight = 0;
  for (let k = 0; k < size; k++) {
    const next = k + 1 - ((k + 1) % nphi === 0 ? nphi : 0);
    connect(k, next, 0, ds * (h[k] + h[next]) / (2 * arc));
    if (k + nphi < size) connect(k, k + nphi, 2, 2 * arc / (ds * (h[k] + h[k + nphi])));
  }
  for (let i = 0; i < weights.length; i += 4) {
    maxWeight = Math.max(maxWeight, weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3]);
  }
  return { ns, nphi, length, area, neighbors, weights, maxWeight };
}
