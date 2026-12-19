// 자동 선택 경계값과 장치 한도, 링크 변환 및 외피 판정을 회귀 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, settings, allows, validProfile, version } from '../src/simulation/flow/policy.js';
import { gpuLattice, timed } from '../src/simulation/flow/webgpu.js';
import { details } from '../src/vehicle-details.js';
import { domain } from '../src/simulation/flow/domain.js';
import { planLinks } from '../src/simulation/flow/lbm.js';
import { modelGeometry } from '../src/simulation/flow/models.js';
import { surface } from '../src/simulation/flow/sample.js';

test('자동 비교는 20% 이득과 3초 예산, 수동 선택은 사용자 요청을 따른다', () => {
  const times = { cpu: 1000, basic: 800, medium: 3000, high: 3001 };
  assert.equal(choose('auto', 'auto', times), 'medium');
  assert.equal(choose('auto', 'basic', times), 'basic');
  times.basic++;
  assert.equal(choose('auto', 'auto', times), 'cpu');
  assert.equal(choose('cpu', 'high', times), 'cpu');
  assert.equal(choose('auto', 'high', times), 'high');
  assert.equal(choose('webgpu', 'auto', { basic: 4000 }), 'basic');
  assert.equal(choose('auto', 'auto', {}), 'cpu');
});

test('버전, 기간, 비용과 장치 한도가 유효한 측정만 재사용한다', () => {
  const p = { version, time: 1, times: { cpu: 1200, basic: 700 }, limits: 'a' };
  assert.ok(validProfile(p, 'a', 2));
  for (const bad of [null, { version: 0 }, { ...p, time: 3 }, { ...p, times: { basic: -1 } }])
    assert.ok(!validProfile(bad, 'a', 2));
  assert.ok(!validProfile(p, 'a', 604800001));
  assert.ok(!validProfile(p, 'b', 2));
});

test('품질별 시간 척도와 단일 GPU 버퍼 한도를 검사한다', () => {
  const limits = { maxBufferSize: 1e8, maxStorageBufferBindingSize: 20e6, maxStorageBuffersPerShaderStage: 5,
    maxComputeInvocationsPerWorkgroup: 128, maxComputeWorkgroupSizeX: 128, maxComputeWorkgroupsPerDimension: 65535 };
  assert.ok(allows(limits, 12));
  assert.ok(!allows(limits, 16));
  assert.deepEqual(settings('high'), { D: 16, period: 64, ramp: 1280, maxSteps: 3600 });
});

test('같은 도메인의 CPU와 GPU가 모든 방향에서 같은 셀을 참조한다', () => {
  const grid = domain('plane', 45, 4);
  const { links, cells } = planLinks(grid);
  const gpu = planLinks(grid, true).links;
  for (const k of cells) for (let i = 0; i < 19; i++) {
    const idx = links[19*k+i];
    assert.equal(gpu[i*grid.size+k], (idx%19)*grid.size + Math.floor(idx/19));
  }
  assert.equal(gpu[0], 0xffffffff);
});

test('차량과 항공기 외피에서 묻힌 정점을 제외하고 얇은 부품을 복셀화한다', () => {
  for (const key of ['car', 'plane']) {
    const geo = modelGeometry(key);
    assert.ok(geo.attributes.position.count > 10000);
    assert.ok(geo.attributes.normal.array.every(Number.isFinite));
    for (const D of [8, 12, 16]) for (const deg of [270, 45]) {
      const grid = domain(key, deg, D);
      assert.ok(grid.solid.some(Boolean));
      const { diagnostics, surfaceValid } = surface({ grid, rho: new Float32Array(grid.size).fill(1) }, geo);
      assert.ok(diagnostics.buried > 0);
      assert.ok(diagnostics.coverage > 0.85);
      assert.ok(surfaceValid.every((v, i) => !v || geo.userData.exposed[i]));
    }
  }
});

test('부분 할당 실패 시 이미 준비한 GPU 버퍼와 오류 범위를 해제한다', async () => {
  const saved = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { STORAGE: 1, COPY_DST: 2 };
  let count = 0, scopes = 0, destroyed = 0;
  const device = {
    limits: { maxBufferSize: 1e8, maxStorageBufferBindingSize: 1e8, maxStorageBuffersPerShaderStage: 5,
      maxComputeInvocationsPerWorkgroup: 128, maxComputeWorkgroupSizeX: 128,
      maxComputeWorkgroupsPerDimension: 65535, minUniformBufferOffsetAlignment: 256 },
    queue: { writeBuffer() {} },
    pushErrorScope() { scopes++; },
    popErrorScope() { scopes--; },
    createBuffer() {
      if (++count === 3) throw Error('할당 실패');
      return { destroy() { destroyed++; } };
    },
  };
  try {
    await assert.rejects(gpuLattice({ device }, domain('car', 270), settings('basic')), /할당 실패/);
    assert.equal(scopes, 0);
    assert.equal(destroyed, 2);
  } finally {
    if (saved) globalThis.GPUBufferUsage = saved;
    else delete globalThis.GPUBufferUsage;
  }
});

test('시간 제한 이후 도착한 GPU 장치를 해제한다', async () => {
  let resolve, released;
  const pending = new Promise(done => { resolve = done; });
  await assert.rejects(timed(pending, 1, device => { released = device; }), /시간 초과/);
  resolve('late');
  await pending;
  assert.equal(released, 'late');
});

test('세부 외장 메시의 좌표·인덱스와 재질별 병합 상태가 유효하다', () => {
  for (const key of ['car', 'plane']) {
    const meshes = details(key).children;
    assert.ok(meshes.length > 0 && meshes.length <= 16);
    for (const { geometry: geo } of meshes) {
      assert.ok(geo.attributes.position.array.every(Number.isFinite));
      assert.ok(geo.attributes.normal.array.every(Number.isFinite));
      assert.ok(geo.index.array.every(index => index < geo.attributes.position.count));
    }
  }
});
