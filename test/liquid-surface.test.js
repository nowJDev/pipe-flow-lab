// 수면과 유리 렌더링의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {thickness,resolution} from '../src/simulation/liquid/optics.js';
test('가림 깊이와 기기 픽셀 크기',()=>{
 assert.equal(thickness(100,10,0,120),20);
 assert.equal(thickness(100,10,0,100),10);
 assert.equal(thickness(100,10,12,120),0);
 assert.deepEqual(resolution(711,20),[356,10]);
});
