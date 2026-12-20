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

import {vessel,world} from '../src/simulation/liquid/vessels.js';
import {experiment} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';
import * as motion from '../src/simulation/liquid/motion.js';
test('기울인 비커의 유한 입술을 왕복한 실제 시각과 부호 체적을 저장한다',()=>{
 const c=vessel('beaker',0,.12,0,.3);
 const s=experiment({d:.005,capacity:1,cups:[c],fill:0,recordPorts:true});
 s.n=s.initial=s.id[0]=1;
 for(const [i,h] of [.077,.085,.077].entries()){
   [s.x[0],s.y[0],s.z[0]]=world(c,.02,h,0);s.time=i*.01;measure(s);
 }
 assert.equal(s.inv.portEvents.length,2);
 assert.ok(Math.abs(s.inv.portEvents[0].time-.005)<1e-6);
 assert.equal(totals(s).flows['A.rim'].netMl,0);
 assert.ok(s.inv.portEvents[1].signedMl<0);
});
test('낙하 교점은 수평 두 축과 입자 반경을 모두 적용하고 내부 통로를 제외한다',()=>{
 const target=vessel('glass',0,.1);
 const hit=z=>motion.landing(target,[0,.22,z],[0,0,0],9.81,.0025);
 assert.equal(hit(.0475).inside,false);
 assert.equal(hit(.038).inside,false);
 assert.equal(hit(.03).inside,true);
 assert.equal(motion.landing(vessel('hourglass'),[0,.3,0],[0,0,0],9.81,.0025),null);
});
