// 특수 컵의 균일 PBF 병렬 행과 동작 예측의 시간·공간 한도를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {experiment,control} from '../src/simulation/liquid/engine.js';
import {motionWindow,advance} from '../src/simulation/liquid/motion.js';
import {rowDispatch,parallelStage} from '../src/simulation/liquid/gpu/submit.js';

test('특수 용기 급수는 작은 묶음부터 불완전한 그룹까지 처리하고 장치·점유 한도를 지킨다',()=>{
  const s={capacity:20000,n:1280,d:.0025,model:'pbf',mode:'legacy',specialBatch:true,cups:[{},{shape:true}]};
  const pipelines={parallelRows:{},parallelDensity:{},parallelCorrect:{}};
  const count=extra=>rowDispatch({...s,...extra},16,true,pipelines);
  assert.equal(count({}),352);
  assert.equal(count({n:1921}),513);
  assert.equal(count({n:6400}),1632);
  assert.deepEqual(parallelStage('density',count({n:1921})),['parallelDensity',129]);
  assert.equal(count({n:19200}),0);
  assert.equal(count({specialBatch:false}),0);
  assert.equal(count({parallelPBF:false}),0);
  assert.equal(count({cacheVisits:false}),0);
  assert.equal(count({partialRows:true}),0);
  assert.equal(rowDispatch(s,16,false,pipelines),0);
});

function moving(){
  const cups=homes(['glass','beaker']);
  const s=experiment({cups,capacity:100,d:.005,fill:5});
  control(s,{seq:1,id:0,action:'transfer'});
  return s;
}
test('상승 중 정지한 B의 크기는 시간 상한에 영향을 주지 않고 실제 병진만 포함한다',()=>{
  const s=moving(),a=motionWindow(s,50000);
  s.cups[1].bounds=[-.3,0,-.3,.3,.3,.3];
  const b=motionWindow(s,50000);
  assert.ok(Math.abs(a.wall-.24)<1e-8);
  assert.equal(a.us,b.us);
  assert.equal(a.wall,b.wall);
  assert.ok(a.us*(s.maxSpeed+a.wall)<=.25*s.d*1e6);
});
test('경유점에 이르기 전의 안전한 자세만 반환하고 다음 스텝은 별도로 처리한다',()=>{
  const s=moving();
  s.action.points[0].y=s.cups[0].y+.00084;
  const batch=motionWindow(s,10000,1000);
  assert.equal(batch.frames.length,3);
  assert.equal(batch.boundary,'waypoint');
  assert.equal(batch.next.time,.003);
  assert.equal(batch.next.action.points.length,s.action.points.length);
  assert.equal(motionWindow(batch.next,10000,1000),null);
  for(let i=0;i<3;i++){advance(s,.001);s.time+=.001;}
  assert.deepEqual(batch.next.cups,s.cups);
});
test('두 컵이 함께 움직이면 회전 중인 B의 벽 속력과 중력 상한을 포함한다',()=>{
  const s=moving();
  s.targets[1]={...s.targets[1],a:.3,y:.2};
  s.g=10000;
  const batch=motionWindow(s,10000);
  assert.ok(batch.wall>.24);
  assert.ok(batch.us<=Math.sqrt(.25*s.d/s.g)*1e6);
});
