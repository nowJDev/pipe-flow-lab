// 알고리즘 해설의 그래프와 표가 같은 출처와 판정을 쓰는지 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ratio, performanceData, errors, pipeSeries, metricRow } from '../src/guide/evidence.js';

test('판정 불가, 허용 오차 0과 상대·절대 단위를 구분한다', () => {
  assert.equal(ratio(0,0), null);
  assert.equal(ratio(null,1), null);
  assert.equal(ratio(.01,.05), 20);
  assert.equal(metricRow({error:.01,errorKind:'relative'})[3], '1%');
  assert.equal(metricRow({error:.2,unit:'%'})[3], '0.2');
  assert.ok(metricRow({error:.01,errorKind:'relative'}).includes('상대'));
  assert.ok(metricRow({error:0,errorKind:'absolute'}).includes('절대'));
  assert.ok(errors.headers.includes('오차 종류'));
  assert.match(metricRow({status:'incomparable', reason:'누락'}).at(-1), /비교 불가.*누락/);
});
test('기록한 단축률, 실패, 이론값의 출처를 보존한다', () => {
  const record = readFileSync(performanceData.source, 'utf8');
  assert.equal(performanceData.kind, 'recorded');
  for (const row of performanceData.rows) for (const v of row) assert.ok(record.includes(v));
  assert.equal(performanceData.rows[0].at(-1), '28.0%');
  assert.ok(errors.rows.some(r => r.includes('실패')));
  assert.equal(pipeSeries('temperature').kind, 'illustration');
  assert.deepEqual(pipeSeries('pressureDemo').rows.map(r => r[1]), [5,4,3,2,1]);
});
