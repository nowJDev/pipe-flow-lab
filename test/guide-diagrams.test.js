// 알고리즘 해설의 흐름도 원본과 단계 표시 및 실패 격리를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, render } from '../src/guide/diagrams.js';

test('문서와 동일한 분기, 접근성 제목, 단계별 클래스를 쓴다', () => {
  const doc = readFileSync('docs/algorithm-guide/02-flowcharts.md', 'utf8');
  const blocks = [...doc.matchAll(/```mermaid\s+([\s\S]+?)```/g)];
  for (const [i, key] of ['pipe', 'flow', 'device'].entries()) {
    const raw = readFileSync('src/guide/diagrams/' + key + '.mmd', 'utf8');
    assert.equal(raw.trim().replaceAll('\r',''), blocks[i][1].trim().replaceAll('\r',''));
    const { title, description, nodes, source } = describe(raw);
    assert.ok(title && description);
    assert.equal(nodes.length, [9,14,11][i]);
    for (const [id, label] of nodes) {
      assert.ok(label && source.includes('class ' + id + ' step-' + id));
    }
    assert.match(raw, [/PMode -->\|국소\| PLocal/, /FLoop -->\|균일 격자\| FInspect/, /DRetry --> DCpu/][i]);
  }
});
test('렌더 실패 또는 탭 전환 후 SVG를 삽입하지 않는다', async () => {
  assert.equal(await render(async () => { throw Error(); }, () => true), null);
  assert.equal(await render(async () => ({ svg:'late' }), () => false), null);
});
