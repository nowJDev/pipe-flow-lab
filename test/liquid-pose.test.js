// 액체 유동 pose 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {vessel,local,world,minHeight} from '../src/simulation/liquid/vessels.js';
import {rotation,interpolate,angular} from '../src/simulation/liquid/pose.js';
import {wallVelocity} from '../src/simulation/liquid/boundaries.js';
test('세 축 회전과 역변환, 최단 보간과 각속도',()=>{
 const c={...vessel('glass'),rx:Math.PI/2,ry:.4,a:.7};
 const p=world(c,0,.012,0);
 assert.ok(p[2]>.01);
 assert.ok(Math.abs(local(c,...p)[1]-.012)<1e-10);
 const start=vessel('glass'),t={...start,a:1};
 assert.ok(Math.abs(rotation(c).length()-1)<1e-8);
 assert.ok(Math.abs(interpolate(start,t,.5).angleTo(rotation({...start,a:.5})))<1e-7);
 assert.ok(Math.abs(angular(start,t,.5)[2]+2)<1e-8);
 assert.ok(minHeight({...c,ry:0,a:0},0)>.04);
 const v=wallVelocity({...start,spin:[1,0,0]},0,start.y+.1,0);
 assert.ok(Math.abs(v[2]-.1)<1e-7);
});
import {path,advance} from '../src/simulation/liquid/motion.js';
import {homes} from '../src/simulation/liquid/controls.js';
test('자동 따르기에서 부츠 앞코의 바닥보다 입구를 낮추고 궤적을 복귀한다',()=>{
 const cups=homes(['boot','beaker']);
 const home=structuredClone(cups[0]);
 const s={cups,targets:structuredClone(cups),time:0};
 path(s,0,true);
 const target=s.action.points.at(-1);
 assert.ok(world(target,0,.1,0)[1]<world(target,.079,0,0)[1]);
 for(let i=0;i<5000&&s.action;i++){
   advance(s,.002);s.time+=.002;
   assert.ok(!s.obstacle);
 }
 assert.equal(s.action,null);
 for(const k of ['x','y','z','a','rx','ry'])assert.ok(Math.abs(s.cups[0][k]-home[k])<1e-8);
});
