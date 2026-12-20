// 움직이는 컵의 직전 및 현재 자세를 같은 좌표계로 맞춰 선분을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {auditSegments} from '../src/simulation/liquid/gpu/batch.js';
import {homes} from '../src/simulation/liquid/controls.js';
test('물이 따라 움직일 때와 정지한 물을 벽이 지나갈 때를 구분한다',()=>{
  const [c]=homes(['glass','honeycomb']);
  const moved={...c,x:c.x+.12};
  const frame=new Float32Array(20);
  frame.set([c.x,c.y+.02,c.z]);
  const check=x=>{
    frame.set([x,c.y+.02,c.z],4);
    return auditSegments([{n:1}],frame.buffer,80,{cups:[c],capacity:1,frames:[[moved]]}).leaks;
  };
  assert.equal(check(moved.x),0);
  assert.equal(check(c.x),1);
});
