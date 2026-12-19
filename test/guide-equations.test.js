// 알고리즘 해설의 모드별 공식, 단위와 개별 실패 처리를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { equationsFor, typeset } from '../src/guide/equations.js';

test('전체와 국소 확산의 식을 구분한다', () => {
  assert.deepEqual(equationsFor('pipe','full').map(e => e.id), ['range','series']);
  assert.deepEqual(equationsFor('pipe','local').map(e => e.id), ['local']);
});
test('모든 식을 변환하고 잘못된 식만 평문으로 남긴다', async () => {
  const { default: math } = await import('katex');
  const flow = equationsFor('flow');
  assert.deepEqual(flow.map(e => e.id), ['bgk','pressure','force']);
  assert.equal(typeset(math,'\\missingcommand'), null);
  for (const eq of [...flow, ...equationsFor('pipe','full'), ...equationsFor('pipe','local')]) {
    assert.ok(eq.plain && eq.question && eq.variables.length);
    assert.match(typeset(math, eq.tex), /katex-mathml/);
  }
  assert.match(flow[1].variables.join(' '), /Pa/);
});
