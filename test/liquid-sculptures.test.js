// 액체 유동 sculptures 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {vessel,capacity} from '../src/simulation/liquid/vessels.js';
import {model,extract} from '../src/simulation/liquid/geometry/compile.js';
import {sections} from '../src/simulation/liquid/geometry/regions.js';
import {homes} from '../src/simulation/liquid/controls.js';
test('장식을 바꿔도 잔량은 같고 덤벨은 양쪽 방이 연결된다',()=>{
 for(const name of ['skull','duck','bulb','dumbbell','dragon']){
   const spec=model(name);
   assert.ok(extract(spec,1.5).index.length>1000);
   const volume=capacity(vessel(name));
   assert.ok(volume>40);
   assert.ok(Math.abs(sections({...spec,color:0}).total-volume)<.1);
 }
 const [a,b]=homes(['dumbbell','dumbbell']);
 assert.ok(b.x+b.bounds[0]>a.x+a.bounds[3]);
});
