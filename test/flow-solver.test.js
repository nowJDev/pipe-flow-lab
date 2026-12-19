// 바람 좌표, 경계 링크, 유체 보존성 및 표면·유선의 방향을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { domain, normalize, wind } from '../src/simulation/flow/domain.js';
import { lattice, directions, opposite, weights, U } from '../src/simulation/flow/lbm.js';
import { surface, streamlines } from '../src/simulation/flow/sample.js';
import { modelGeometry, models } from '../src/simulation/flow/models.js';

test('방위는 바람이 오는 쪽이고 360도마다 반복한다', () => {
  assert.equal(normalize(360), 0);
  assert.equal(normalize(-1), 359);
  assert.equal(normalize(359.6), 0);
  assert.equal(wind(0).world(1, 0, 0)[2], 1);
  assert.equal(wind(90).world(1, 0, 0)[0], -1);
  assert.ok(Math.abs(wind(359).world(1, 0, 0)[0]) < 0.018);
});

test('D3Q19 가중치, 고체 반사와 옆면의 접선 이동을 보존한다', () => {
  assert.equal(directions.length, 19);
  assert.ok(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-12);
  opposite.forEach((j, i) => assert.equal(opposite[j], i));
  const grid = domain(null, 0, 4);
  const { index } = grid;
  grid.solid[index(4, 4, 4)] = 1;
  const { links } = lattice(grid);
  const dir = (x, y, z) => directions.findIndex(([a, b, c]) => x === a && y === b && z === c);
  assert.equal(links[19 * index(5, 4, 4) + dir(1, 0, 0)], 19 * index(5, 4, 4) + dir(-1, 0, 0));
  assert.equal(links[19 * index(5, 0, 0) + dir(1, 1, 0)], 19 * index(4, 0, 0) + dir(1, -1, 0));
  assert.equal(links[19 * index(5, 0, 0) + dir(0, 1, 1)], 19 * index(5, 0, 0) + dir(0, -1, -1));
});

test('물체 없는 도메인에서 평형과 입출구 질량 유량을 유지한다', () => {
  const sim = lattice(domain(null, 0), { rampSteps: 0 });
  for (let i = 1; i <= 64; i++) {
    sim.step();
    if (i !== 1 && i !== 64) continue;
    assert.ok(sim.rho.every(r => Math.abs(r - 1) < 1e-6));
    assert.ok(sim.velocity.every((v, k) => Math.abs(v - (k % 3 ? 0 : U)) < 1e-4));
    assert.ok(sim.check().fluxImbalance < 0.01);
  }
});

test('일곱 형상에 고체 셀이 있고 중공 파이프는 양 끝이 열린다', () => {
  assert.equal(Object.keys(models).length, 7);
  for (const key of Object.keys(models)) {
    const grid = domain(key, 37);
    assert.ok(grid.solid.some(Boolean));
    assert.ok(modelGeometry(key).attributes.position.count > 0);
  }
  const grid = domain('pipe', 270);
  for (let x = 0; x < grid.nx; x++) assert.equal(grid.solid[grid.index(x, 16, 16)], 0);
});

function compute(key, angle) {
  const grid = domain(key, angle);
  const sim = lattice(grid, { rampSteps: 0 });
  for (let i = 0; i < 100; i++) sim.step();
  const geo = modelGeometry(key);
  const result = surface(sim, geo);
  assert.ok(result.diagnostics.coverage >= 0.85);
  return { sim, result, points: geo.attributes.position };
}

test('구체의 고압면이 반전하고 큐브는 대각 유입에 다르게 반응한다', () => {
  for (const deg of [0, 180]) {
    const { result, points } = compute('sphere', deg);
    const max = result.Cp.indexOf(Math.max(...result.Cp));
    assert.ok(points.getZ(max) * (deg === 0 ? -1 : 1) > 0.3);
  }
  const a = compute('cube', 0);
  const b = compute('cube', 45);
  assert.notDeepEqual(a.sim.grid.solid, b.sim.grid.solid);
  assert.ok(a.result.Cp.some((v, i) => Math.abs(v - b.result.Cp[i]) > 0.1));
});

test('계산한 유선은 고체 셀을 통과하지 않는다', () => {
  const { sim } = compute('sphere', 270);
  const { linePositions: p, lineOffsets: offsets } = streamlines(sim);
  assert.equal(offsets.length, 37);
  assert.ok(offsets.at(-1) * 3 > 3000);
  for (let line = 0; line < 36; line++) {
    for (let i = offsets[line] + 1; i < offsets[line + 1]; i++) {
      for (let t = 0; t <= 1; t += 0.25) {
        const xyz = [0, 1, 2].map(d => p[3 * i + d] * t + p[3 * i + d - 3] * (1 - t));
        assert.ok(sim.grid.fluid(sim.grid.local(...xyz)));
      }
    }
  }
});

test('모든 후보가 고체이면 표면 압력계수가 결측이다', () => {
  const grid = domain(null, 0);
  grid.solid.fill(1);
  const { surfaceValid, diagnostics } = surface({ grid, rho: new Float64Array(grid.size) }, modelGeometry('cube'));
  assert.ok(surfaceValid.every(flag => flag === 0));
  assert.equal(diagnostics.coverage, 0);
});

test('중공 파이프의 안쪽 법선은 통로를 향한다', () => {
  const { position, normal } = modelGeometry('pipe').attributes;
  let count = 0;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i), z = position.getZ(i);
    if (Math.abs(position.getX(i)) < 0.48 && Math.hypot(y, z) < 0.2) {
      assert.ok(y * normal.getY(i) + z * normal.getZ(i) < -0.18);
      count++;
    }
  }
  assert.ok(count > 0);
});

test('기본 초기화는 정지 상태에서 640스텝 동안 입구와 내부 유체를 함께 가속한다', () => {
  const grid = domain(null, 270, 4);
  const sim = lattice(grid);
  assert.ok(sim.velocity.every(v => v === 0));
  for (let step = 1; step <= 672; step++) {
    sim.step();
    if (step % 160 !== 0 && step !== 672) continue;
    const target = U * (1 - Math.cos(Math.PI * Math.min(step / 640, 1))) / 2;
    assert.ok(sim.velocity.every((v, i) => Math.abs(v - (i % 3 ? 0 : target)) < 1e-5));
    assert.ok(sim.rho.every(r => Math.abs(1 - r) < 1e-5));
  }
});

test('큐브의 대각 유입은 초기화 후 기존 기준을 세 번 연속 충족한다', () => {
  const sim = lattice(domain('cube', 45));
  let consecutive = 0;
  for (let i = 1; i <= 1800; i++) {
    sim.step();
    if ((1800 - i) % 32) continue;
    const { residual, fluxImbalance } = sim.check();
    consecutive = i > 640 && residual <= 0.001 && fluxImbalance <= 0.03 ? consecutive + 1 : 0;
    if (consecutive === 3) break;
  }
  assert.equal(consecutive, 3);
});
