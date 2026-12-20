// 정착 제어, 실패 위치와 승인된 접두부 재계산 한계를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {settleLimit,stepAdvisor,diagnostic,retryPrefix,observation} from '../src/simulation/liquid/stability.js';
test('정착 간격은 이동이나 급수 중 해제하고 물리 상한을 늘리지 않는다',()=>{
  const s={n:1,d:.0025};
  assert.equal(settleLimit(s,4166,true),400);
  assert.equal(settleLimit({...s,d:.005},4166,true),800);
  assert.equal(settleLimit(s,77,true),77);
  for(const extra of [{action:{}},{pour:true},{n:0}])assert.equal(settleLimit({...s,...extra},4166,true),4166);
  assert.equal(settleLimit(s,4166,false),4166);
});
test('위험한 승인과 반려 이력은 세대가 바뀌면 지운다',()=>{
  const a=stepAdvisor();
  a.begin('settle');
  a.accept([{us:600,iterations:5,peak:.019,shift:0}]);
  assert.equal(a.plan(800).extend,6);
  assert.ok(a.plan(800).us<600);
  a.reject(8);
  assert.equal(a.plan(800).extend,8);
  a.begin('move');
  assert.deepEqual(a.plan(1111),{us:1111,extend:false});
  assert.equal(retryPrefix({prefix:2,failure:{flags:8}},8),2);
  assert.equal(retryPrefix({prefix:2,failure:{flags:1}},8),0);
});
test('수지 오류에는 입자 번호를 배정하지 않는다',()=>{
  assert.equal(diagnostic(0,3,2).cause,'inventory');
  assert.equal(diagnostic(0,3,2).slot,null);
  assert.deepEqual(diagnostic((0xffffff-17)*16+5,3,3),{slot:17,mask:5,cause:'particle'});
});
test('관측 도중 오류와 장치 변경은 정상 종료와 다르다',()=>{
  const a={jobId:1,epoch:1,time:1};
  assert.equal(observation(a,{...a,time:2.6},1.5),'complete');
  assert.equal(observation(a,{...a,time:2.6,error:true},1.5),'failed');
  assert.equal(observation(a,{...a,time:2.6,epoch:2},1.5),'changed');
});
test('마감 직전 1µs가 다음 제안의 영구 상한으로 고정되지 않는다',()=>{
  const a=stepAdvisor();a.begin('move');
  a.accept([{us:1,iterations:4,peak:0,shift:0}]);
  assert.ok(a.plan(4166).us>1);
  assert.equal(a.plan(1).us,1);
  for(let k=0;k<20;k++)a.accept([{us:a.plan(4166).us,iterations:4,peak:.019,shift:.046}]);
  assert.ok(a.plan(4166).us>=100);
});
import {restoreBoundary,faultPoint} from '../src/simulation/liquid/gpu/batch.js';
test('중간 사본에 앞선 실패와 새 세대, 변경된 계획은 복구하지 않는다',()=>{
  const k={epoch:2,jobId:1,batchId:3,baseStep:7,throughSeq:9,size:8};
  const e={failure:{flags:8},prefix:4};
  const saved={key:k,plan:1,count:4};
  assert.equal(restoreBoundary(saved,k,1,e),4);
  assert.equal(restoreBoundary(saved,k,1,{...e,prefix:3}),0);
  assert.equal(restoreBoundary(saved,k,1,{...e,prefix:0}),0);
  assert.equal(restoreBoundary(saved,k,1,{failure:{flags:1},prefix:7}),0);
  assert.equal(restoreBoundary(saved,k,2,e),0);
  assert.equal(restoreBoundary(saved,{...k,epoch:3},1,e),0);
});
test('오류 입자는 비유한 값도 JSON에서 구분하고 계측하지 않으면 생략한다',()=>{
  const w=new Uint32Array(128),f=new Float32Array(w.buffer);
  assert.equal(faultPoint(w,f),null);
  w[109]=1;f[110]=NaN;f[114]=Infinity;f[116]=1.04;w[120]=2;
  const point=JSON.parse(JSON.stringify(faultPoint(w,f)));
  assert.equal(point.position[0],'NaN');
  assert.equal(point.velocity[1],'Infinity');
  assert.equal(point.place,2);
});
import {retryMotion} from '../src/simulation/liquid/gpu/resume.js';
test('단일 이동 중 수치 반려는 입자 버퍼와 재고가 복구된 시점에만 재시도한다',()=>{
  const saved={n:8,step:11,time:2,lastSeq:9,cups:[{x:1}],targets:[],action:{from:0}};
  const s={...saved,cups:[{x:2}]};
  const e={failure:{cause:'particle',sum:8,n:8},rolledBack:true};
  assert.equal(retryMotion(s,saved,{...e,rolledBack:false},.0002,0),null);
  assert.equal(retryMotion(s,saved,{...e,failure:{cause:'inventory'}},.0002,0),null);
  assert.equal(retryMotion(s,saved,e,.0002,0),.0001);
  assert.equal(s.cups[0].x,1);
  assert.equal(retryMotion(s,saved,e,.0002,6),0);
});
import {bridgeMotion} from '../src/simulation/liquid/gpu/resume.js';
test('CPU 복구는 한 스텝의 시간·자세·수지를 함께 승인하며 실패한 사본을 버린다',()=>{
  const s={step:3,n:1,time:.1,created:1,serial:1,drained:0,initial:0,compression:0,id:[1],inv:{counts:[0,1,0,0],leaks:0}};
  const step=c=>{c.step++;c.time+=.0002;return .0002;};
  assert.equal(bridgeMotion(s,.0002,step).state.step,4);
  assert.equal(s.step,3);
  for(const changed of [{compression:.03},{n:0},{id:[2]},{inv:{counts:[1,1,0,0],leaks:0}}])
    assert.throws(()=>bridgeMotion(s,.0002,c=>{Object.assign(c,changed);return step(c);}));
  assert.throws(()=>bridgeMotion(s,.0001,step));
});
