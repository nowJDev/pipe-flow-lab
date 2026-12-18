// 1인칭 카메라가 현재 시선과 키 상태를 올바르게 이동에 반영하는지 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';

test('W는 카메라가 바라보는 방향으로 이동한다', async () => {
  const { driveCamera } = await loadCamera();
  const camera = new PerspectiveCamera();
  camera.rotation.y = Math.PI / 2;
  driveCamera(camera, new Set(['KeyW']), 1);
  assert.ok(camera.position.x < -1);
  assert.ok(Math.abs(camera.position.z) < 0.00001);
});

test('Q와 E는 시선 각도에 관계없이 월드 높이를 바꾼다', async () => {
  const { driveCamera } = await loadCamera();
  const camera = new PerspectiveCamera();
  camera.rotation.x = 0.4;
  driveCamera(camera, new Set(['KeyQ']), 1);
  assert.ok(camera.position.y < -1);
  assert.equal(camera.position.z, 0);
  driveCamera(camera, new Set(['KeyE']), 1);
  assert.equal(camera.position.y, 0);
});

test('대각선 이동의 속도는 유지하고 Shift만 속도를 높인다', async () => {
  const { driveCamera } = await loadCamera();
  const camera = new PerspectiveCamera();
  driveCamera(camera, new Set(['KeyD']), 1);
  const baseline = camera.position.length();
  camera.position.set(0, 0, 0);
  driveCamera(camera, new Set(['KeyD', 'KeyS']), 1);
  assert.ok(Math.abs(camera.position.length() - baseline) < 0.00001);
  camera.position.set(0, 0, 0);
  driveCamera(camera, new Set(['KeyD', 'ShiftLeft']), 1);
  assert.ok(camera.position.length() > baseline);
});

async function loadCamera() {
  try {
    return await import('../src/fly-camera.js');
  } catch (error) {
    assert.fail('카메라 제어 모듈을 불러올 수 없습니다. ' + error.code);
  }
}
