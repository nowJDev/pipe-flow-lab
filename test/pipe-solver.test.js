// 배관 격자의 형상과 소스 고정, 확산 해의 정확도와 보존성을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGrid, makePath, radius } from '../src/simulation/pipe/geometry.js';
import { createField, sample, metrics } from '../src/simulation/pipe/solver.js';

for (const id of ['straight', 'elbow', 'coil']) {
  test(id + ' 표면의 두 필드가 새 클릭만 최대값으로 유지한다', () => {
    const grid = makeGrid(id);
    for (const config of Object.values(metrics)) {
      const field = createField(grid, config);
      const at = (u, v) => sample(grid, field.values, u, v);
      for (const [u, v] of [[0.32145, 0.999], [0, 0], [1, 1]]) {
        field.source(u, v);
        if (u !== 0.32145) assert.equal(at(0.32145, 0.999), config.base);
        for (let i = 0; i < 80; i++) field.step();
        assert.ok(Math.abs(at(u, v) - config.peak) < 1e-4);
        assert.ok(field.values.every(x => x >= config.base && x <= config.peak));
        assert.equal(at(u, 0), at(u, 1));
        assert.ok(at(u, 0.03) > config.base);
      }
      field.reset();
      assert.equal(field.time, 0);
      assert.equal(at(1, 1), config.base);
    }
  });
  test(id + ' 무손실 표면에서 면적 가중합을 보존한다', () => {
    const grid = makeGrid(id);
    const field = createField(grid, { ...metrics.temperature, beta: 0 });
    field.values.forEach((_, i, values) => { values[i] = i % 13; });
    const energy = () => field.values.reduce((sum, x, i) => sum + x * grid.area[i], 0);
    const initial = energy();
    for (let i = 0; i < 50; i++) field.step();
    assert.ok(Math.abs(energy() / initial - 1) < 1e-6);
  });
}

test('코일은 공간상 가까운 다음 바퀴로 직접 확산하지 않는다', () => {
  const grid = makeGrid('coil');
  const field = createField(grid, metrics.temperature);
  field.source(0.25, 0);
  field.step();
  assert.equal(sample(grid, field.values, 0.75, 0), 20);
  for (const v of [0.02, 0.98]) assert.ok(sample(grid, field.values, 0.25, v) > 20);
});

test('일자 관 이음매 양쪽의 확산은 대칭이다', () => {
  const grid = makeGrid('straight');
  const field = createField(grid, metrics.temperature);
  field.source(0.25, 0);
  field.step();
  const at = v => sample(grid, field.values, 0.25, v);
  assert.ok(Math.abs(at(0.02) - at(0.98)) < 1e-10);
});

test('둘레 방향 첫 모드가 해석해로 수렴한다', () => {
  function error(n) {
    const grid = makeGrid('straight', 32, n);
    const field = createField(grid, { ...metrics.temperature, beta: 0 });
    field.values.forEach((_, i, values) => { values[i] = Math.sin(2 * Math.PI * (i % n + 0.5) / n); });
    const initial = field.values.slice();
    while (field.time < 100) field.step(Math.min(100 - field.time, 0.1 * (32 / n) ** 2));
    const factor = Math.exp(-metrics.temperature.D * field.time / radius ** 2);
    return Math.max(...field.values.map((v, i) => Math.abs(v / (initial[i] * factor) - 1)));
  }
  const coarse = error(32);
  assert.ok(coarse < 0.02 && error(64) < coarse);
});

test('배관 비인접 구간은 외경만큼 떨어지고 단면 방향이 연속이다', () => {
  for (const id of ['straight', 'elbow', 'coil']) {
    const { frames, length } = makePath(id);
    const ds = length / (frames.length - 1);
    for (let i = 1; i < frames.length; i++) {
      const { center, N, B, T } = frames[i];
      assert.ok(N.dot(frames[i-1].N) > 0.97);
      assert.ok(Math.abs(T.dot(N)) < 1e-9 && Math.abs(T.dot(B)) < 1e-9);
      // 두 선분에서 가까운 끝점까지의 거리 합은 최대 ds다.
      for (let j = 0; j < i && (i - j) * ds > 4 * radius; j++) {
        assert.ok(center.distanceTo(frames[j].center) - ds > 2 * radius);
      }
    }
  }
});
