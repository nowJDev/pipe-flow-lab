// 배관 측정값과 예제 유선이 뷰어에서 지켜야 할 데이터 계약을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';

test('배관의 경계와 양 끝을 올바른 측정 구간에 연결한다', async () => {
  const data = await loadDemoData();
  assert.equal(data.segmentAt(0).id, 'P-01');
  assert.equal(data.segmentAt(0.26).id, 'P-02');
  assert.equal(data.segmentAt(1).id, 'P-05');
});

test('온도와 압력은 각자의 값, 단위, 범례를 사용한다', async () => {
  const data = await loadDemoData();
  const elbow = data.segmentAt(0.6);
  assert.equal(data.reading(elbow, 'temperature'), '78 °C');
  assert.equal(data.reading(elbow, 'pressure'), '3.4 bar');
  assert.notDeepEqual(data.metrics.temperature.range, data.metrics.pressure.range);
  for (const [key, { range: [min, max] }] of Object.entries(data.metrics)) {
    assert.ok(data.segments.every((segment) => segment[key] >= min && segment[key] <= max));
  }
});

test('유선의 방향과 순서를 유지하며 설비 메시를 통과하지 않는다', async () => {
  const { makeStreamline, bodyRadius } = await loadDemoData();
  for (const [y, z] of [[0.3, 0], [-0.8, 0], [1.6, -0.8], [-2.6, 0.4]]) {
    const points = makeStreamline(y, z);
    assert.ok(points.length > 2);
    assert.ok(points[0][0] < 0 && points.at(-1)[0] > 0);
    for (const [[x, y, z], [nextX]] of points.slice(0, -1).map((point, index) => [point, points[index + 1]])) {
      assert.ok(x < nextX);
      assert.ok(Math.hypot(x, y, z) > bodyRadius);
    }
  }
});

test('설비 표면 압력이 상류 면에서 최대가 된다', async () => {
  const { surfacePressure, bodyRadius } = await loadDemoData();
  assert.equal(surfacePressure(-bodyRadius), 50);
  assert.ok(surfacePressure(-bodyRadius) > surfacePressure(0));
  assert.ok(surfacePressure(0) > surfacePressure(bodyRadius));
});

async function loadDemoData() {
  try {
    return await import('../src/demo-data.js');
  } catch (error) {
    assert.fail('예제 데이터 모듈을 불러올 수 없습니다. ' + error.code);
  }
}
