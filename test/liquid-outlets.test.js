// 액체 유동 outlets 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {crossings,track} from '../src/simulation/liquid/ports.js';
import {model} from '../src/simulation/liquid/geometry/compile.js';
test('일곱 구멍 중 한 곳을 왕복하며 떨림은 제외한다',()=>{
 const ports=model('wateringCan').ports;
 for(const p of ports.slice(1)){
  const [,y,z]=p.center;
  const hits=crossings(ports,[96,y,z],[102,y,z]);
  assert.equal(hits.length,1);
  assert.equal(hits[0].port.id,p.id);
 }
 const item={},result=[];
 for(const x of [96,98.1,97.8,98.2,101,99,96]){
  result.push(...track(item,ports,[x,64,0],.5,result.length+.1));
 }
 assert.deepEqual(result.map(x=>x.direction),[1,-1]);
 const h=model('hourglass');
 assert.ok(h.ports.every(p=>p.to!=='outside'));
 assert.equal(crossings(h.ports,[0,39,0],[0,41,0])[0].port.id,'neck');
});
