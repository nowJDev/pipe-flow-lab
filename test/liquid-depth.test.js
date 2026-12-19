// 액체 유동 25단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as o from '../src/simulation/liquid/optics.js';
test('근평면과 벽 사이의 광선 길이만 누적한다',()=>{
 assert.equal(o.visibleSpan?.([0,0,-1],[1,4],[2,3]),1);
 assert.equal(o.visibleSpan([0,0,-1],[1,4],[0,.5]),0);
 assert.equal(o.visibleSpan([.6,0,-.8],[1,3],[0,5]),2.5);
});
test('두 입자가 겹치면 가려지지 않은 구간만 각각 더한다',()=>{
 const h=(spans,wall)=>spans.reduce((sum,span)=>sum+o.visibleSpan([0,0,-1],span,[0,wall]),0);
 assert.equal(h([],10),0);
 assert.equal(h([[1,3],[2,5]],10),5);
 assert.equal(h([[1,3],[2,5]],2.5),2);
});
