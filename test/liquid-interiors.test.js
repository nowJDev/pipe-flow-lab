// 액체 유동 interiors 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {vessel,capacity,world} from '../src/simulation/liquid/vessels.js';
import {contains} from '../src/simulation/liquid/boundaries.js';
import {experiment,cpuAdvance} from '../src/simulation/liquid/engine.js';
import {add} from '../src/simulation/liquid/particles.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';
import {reachable} from '../src/simulation/liquid/geometry/regions.js';
import {model} from '../src/simulation/liquid/geometry/compile.js';
test('고리 중심과 밀폐한 벌집, 구역별 재고',()=>{
 const c=vessel('ring');
 assert.equal(contains(c,0,.02,0),false);
 assert.ok(Math.abs(capacity(c)-245.04)<1);
 const hex=model('honeycomb');
 assert.equal(reachable(hex).size,7);
 assert.equal(reachable({...hex,ports:hex.ports.filter(p=>p.to==='outside')}).size,1);
 const s=experiment({d:.004,capacity:5000,fill:70,cups:[vessel('twin')]});
 const t=totals(s);
 assert.ok(t.zones['A.left']&&t.zones['A.right']);
 assert.ok(Math.abs(t.a-t.zones['A.left']-t.zones['A.right'])<1e-6);
});

test('벌집 여섯 통로의 입자 중심선이 열리고 격벽과 칸 구분은 유지된다',()=>{
 const cup=model('honeycomb');
 for(const port of cup.ports.filter(p=>p.to!=='outside')){
   const [u,,v]=port.normal;
   for(let i=0;i<=600;i++){
     const s=i/20,x=u*s,z=v*s;
     assert.ok(cup.wall(x,16,z)>1.25,port.id+' '+s+' mm');
     if(s!==15)assert.equal(cup.region(x,16,z),s<15?'main':port.to);
   }
   for(const y of [7.9,24.1,50])assert.ok(cup.wall(15*u,y,15*v)<0);
   for(const t of [-6.1,6.1])assert.ok(cup.wall(15*u-t*v,16,15*v+t*u)<0);
 }
});

test('벌집의 실제 물기둥이 여섯 하부 창으로 양방향 분산된다',()=>{
 const cup=vessel('honeycomb'),gates=model(cup.type).ports.filter(p=>p.to!=='outside');
 for(const inward of [false,true]){
   const s=experiment({capacity:4000,cups:[cup],d:.0025,fill:0,model:'pbf'});
   for(const [u,,v] of inward?gates.map(p=>p.normal):[[0,0,0]]){
     for(let i=-4;i<=4;i++)for(let j=0;j<12;j++)for(let k=-4;k<=4;k++)if(i*i+k*k<=16)
       add(s,...world(cup,.03*u+i*s.d,(j+.5)*s.d,.03*v+k*s.d));
   }
   s.initial=s.n;
   measure(s);
   while(s.time<.08-1e-9){cpuAdvance(s,.08-s.time);measure(s);}
   const t=totals(s);
   assert.equal(t.leaks+t.residual+t.tray+t.air,0);
   assert.equal(Object.keys(t.flows).length,6);
   for(const p of gates)assert.ok(t.flows['A.'+p.id].netMl*(inward?-1:1)>0);
 }
});
