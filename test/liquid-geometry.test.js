// 액체 유동 geometry 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileVessel,validateMesh,volume,extract} from '../src/simulation/liquid/geometry/compile.js';
import {vessel,capacity} from '../src/simulation/liquid/vessels.js';
const cube={id:'box',bounds:[-22,-4,-22,22,100,22],ports:[{id:'top',center:[0,100,0],normal:[0,1,0],radius:30,from:'main',to:'outside'}],
  region:(x,y,z)=>Math.max(Math.abs(x),Math.abs(z))<=20&&y>=0&&y<=100?'main':'',
  wall:(x,y,z)=>Math.max(Math.max(Math.abs(x),Math.abs(z))-22,-4-y,y-100,Math.min(20-Math.max(Math.abs(x),Math.abs(z)),y))};
test('용량과 벽은 구분하며 뚫리거나 뒤집힌 메시를 거부한다',()=>{
 const g=compileVessel(cube);
 assert.equal(g.locate([0,.05,0]),'main');
 assert.equal(g.locate([.021,.05,0]),'solid');
 assert.equal(g.locate([0,.105,0]),'outside');
 assert.ok(Math.abs(g.volumeMl-160)<.8);
 assert.ok(Math.abs(g.volumeAt(.05)-80)<.4);
 const mesh=extract(cube,1);
 assert.ok(validateMesh(mesh));
 assert.ok(volume(mesh)>0);
 assert.throws(()=>validateMesh({...mesh,index:mesh.index.slice(3)}));
 [mesh.index[0],mesh.index[1]]=[mesh.index[1],mesh.index[0]];
 assert.throws(()=>validateMesh(mesh));
 assert.equal(Math.round(capacity(vessel('glass'))),250);
});
