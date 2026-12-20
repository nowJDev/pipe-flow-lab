// 액체 유동 collision 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../src/simulation/liquid/geometry/compile.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
import {project,sweep,wallDistance} from '../src/simulation/liquid/boundaries.js';
import {particles,add} from '../src/simulation/liquid/particles.js';
import {pairs} from '../src/simulation/liquid/neighbors.js';
import {contact} from '../src/simulation/liquid/geometry/distance.js';
catalog.divider={bounds:[-1,0,-30,1,60,30],ports:[],region:()=> 'bay',wall:(x,y,z)=>Math.max(Math.abs(x)-1,Math.abs(y-30)-30,Math.abs(z)-30)};
test('열린 끝과 얇은 칸막이의 양방향 횡단 및 같은 구역의 차폐',()=>{
 const c=vessel('divider'),s=particles(2,.005);
 s.cups=[c];add(s,-.004,.03,0);add(s,.004,.03,0);
 project(s);
 assert.equal(pairs(s).count,0);
 for(const k of [-1,1]){
   assert.ok(sweep(c,[-k*.04,.03,0],[k*.04,.03,0]));
   assert.equal(sweep(c,[-k*.04,.08,0],[k*.04,.08,0]),false);
   assert.ok(Math.abs(contact(c,k*.002,.03,0).distance-.001)<.0002);
 }
 assert.ok(wallDistance(c,0,.03,0)<0);
});

import * as boundary from '../src/simulation/liquid/boundaries.js';
test('두 끝은 비어 있어도 중간에 회전 격벽이 지나간 궤적을 검출한다',()=>{
 const a=vessel('divider',0,.1,0,-.8),b={...a,a:.8},p=[0,.13,0];
 assert.equal(boundary.movingSweep(a,b,p,p,.001).status,'penetration');
 const c=vessel('glass');
 assert.equal(boundary.movingSweep(c,c,[0,.03,0],[0,.09,0],.002).status,'clear');
 assert.equal(boundary.movingSweep(a,b,p,p,.001,1).status,'unresolved');
});
