// 액체 유동 26단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as o from '../src/simulation/liquid/optics.js';
test('유효하지 않은 중심과 벽 반대편 표본을 섞지 않는다',()=>{
 assert.equal(o.bilateral?.([1,0,1],1,.005),0);
 assert.equal(o.bilateral([1,1,2],1,.005),1);
 assert.equal(o.bilateral([1,1,1.002],1,.005,[1,1,2]),1);
 assert.ok(o.bilateral([1,1,1.002],1,.005)>1);
});
test('빈 행이나 차단 구역을 건너 평활화하지 않는다',()=>{
 assert.equal(o.bilateral([1,0,1.002],0,.005),1);
 assert.equal(o.bilateral([1,1,1.002],0,.005,[1,2,1]),1);
});
