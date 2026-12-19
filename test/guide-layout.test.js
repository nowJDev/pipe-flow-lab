// 알고리즘 해설의 탭별 구성과 비동기 응답 수명을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contentFor, selection } from '../src/guide/content.js';

test('배관과 유동의 질문과 한계를 구분한다', () => {
  assert.notEqual(contentFor('pipe').title, contentFor('flow').title);
  assert.match(contentFor('pipe').limit, /가열/);
  assert.match(contentFor('flow').limit, /층류/);
});
test('최초 배관 선택과 같은 탭 재선택은 한 번만 그린다', () => {
  const view = selection();
  assert.ok(view.select('pipe'));
  assert.equal(view.select('pipe'), false);
});
test('탭을 왕복하거나 해제하면 이전 요청은 폐기한다', () => {
  const view = selection();
  view.select('pipe');
  const old = view.generation();
  view.select('flow');
  view.select('pipe');
  assert.equal(old(), false);
  const now = view.generation();
  assert.ok(now());
  view.select(null);
  assert.equal(now(), false);
});
