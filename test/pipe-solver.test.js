// 배관 격자의 형상과 소스 고정, 확산 해의 정확도와 보존성을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGrid, makePath, radius } from '../src/simulation/pipe/geometry.js';
import { createFullField, createField, sample, metrics } from '../src/simulation/pipe/solver.js';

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

for (const id of ['straight', 'elbow', 'coil']) {
  test(id + ' 전체 확산은 양쪽으로 진행해 4초에 선형 분포에 도달한다', () => {
    const grid = makeGrid(id);
    for (const config of Object.values(metrics)) {
      const { base, peak } = config;
      const f = createFullField(grid, config);
      const at = (u, v = 0) => sample(grid, f.values, u, v);
      f.source(0.5, 0);
      assert.equal(at(0.5), peak);
      assert.equal(at(0.25), base);
      f.step(0.5);
      const early = at(0.25);
      assert.ok(early > base && early < (peak + base) / 2);
      assert.ok(Math.abs(at(0.75) - early) < 1e-8);
      assert.equal(at(0.5), at(0.5, 1));
      f.step(3.5);
      assert.ok(f.done && f.time === 4);
      assert.ok(at(0.5, 0.5) < peak);
      assert.equal(at(0), base);
      assert.equal(at(1), base);
      assert.ok(Math.abs(at(0.25) - (peak + base) / 2) < 0.001);
      assert.ok(at(0.02) > base && at(0.98) > base);
      for (const u of [0, 0.17, 0.91, 1]) {
        f.source(u, 0.997);
        assert.equal(f.time, 0);
        assert.ok(!f.done);
        f.step(5);
        if (u === 0 || u === 1) assert.ok(at(u, 0.497) > (base + peak) / 2);
        assert.ok(Math.abs(at(u, 0.997) - peak) < 1e-5);
        assert.ok(f.values.every(x => x >= base && x <= peak));
        assert.ok(Math.abs(at(u < 0.5 ? (u+1)/2 : u/2, 0.997) - (peak + base)/2) < 0.01);
      }
      f.reset();
      assert.ok(f.values.every(x => x === base));
    }
  });
}

test('전체 확산 범위와 사용자 지정 상한·하한을 적용한다', () => {
  const grid = makeGrid('straight');
  const f = createFullField(grid, { base: -10, peak: 150, reach: 0.5 });
  f.source(0.5, 0.25);
  f.step(4);
  assert.equal(sample(grid, f.values, 0.1, 0.25), -10);
  assert.equal(sample(grid, f.values, 0.5, 0.25), 150);
  assert.ok(sample(grid, f.values, 0.35, 0.25) > -10);
});

test('전체 확산의 가까운 소스와 양 끝은 독립 표본이며 둘레는 주기적이다',()=>{
  for(const shape of ['straight','elbow','coil']){
    const grid=makeGrid(shape);
    for(const config of Object.values(metrics)){
      const field=createFullField(grid,config);
      const at=(u,v)=>sample(grid,field.values,u,v);
      for(const u of [.01,.99,0,1,.5,.5/grid.ns-1e-8,.5/grid.ns,.5/grid.ns+1e-8]){
        for(const v of [0,.25,359.99/360]){
          field.source(u,v);
          for(const dt of [0,2,2]){
            field.step(dt);
            for(const end of [0,1])if(end!==u){
              for(let j=0;j<grid.nphi;j++)assert.equal(at(end,(j+.5)/grid.nphi),config.base);
            }
            assert.ok(Math.abs(at(u,v)-config.peak)<1e-10);
            assert.ok(Math.abs(at(u,1e-12)-at(u,1-1e-12))<1e-7);
          }
          assert.equal(field.axis.length,grid.ns+2+Number(u>0&&u<1&&u!==.5/grid.ns));
          assert.ok(field.axis.includes(u));
          if(u>0&&u<.5/grid.ns)assert.ok(at(u/2,v)<config.peak);
        }
      }
    }
  }
});
