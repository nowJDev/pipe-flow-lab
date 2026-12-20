// 상주 급수의 표시 예산·명령 재사용·목록 판정을 실제 계산 입력으로 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/simulation/liquid/gpu/batch.js';
import * as submit from '../src/simulation/liquid/gpu/submit.js';
import * as neighbors from '../src/simulation/liquid/gpu/neighbors.js';
import {profiler} from '../src/simulation/liquid/gpu/profile.js';

test('입력 상태를 재사용해도 직전 잔여량과 재시도 플래그를 가져오지 않는다',()=>{
  const spots=[[.001,.002],[.003,.004]],s={unit:.125,n:2,rate:50,pour:true,cursor:1};
  const first=batch.inletState(s,5000,spots);
  first[10]=7;first[25]=1;
  s.n=9;s.pour=false;s.cursor=8;
  const next=batch.inletState(s,1000,spots,1800,first);
  assert.equal(next===first,true);
  assert.deepEqual(next,batch.inletState(s,1000,spots,1800));
});

test('빠른 경로는 한 번만 이웃을 구축하고 재시도와 한도 초과는 전부 재검사한다',()=>{
  assert.equal(typeof submit.stepPlan,'function');
  const plan=submit.stepPlan(true,true,4,true);
  assert.deepEqual(plan.slice(0,3),['selectDt','predict','countCells']);
  assert.equal(plan.filter(x=>x==='candidates').length,1);
  assert.equal(plan.filter(x=>x==='density').length,5);
  assert.equal(plan.filter(x=>x==='correct').length,4);
  assert.equal(plan.at(-1),'finish');
  const retry=submit.stepPlan(true,false,6,true);
  assert.equal(retry.filter(x=>x==='candidates').length,7);
  const fallback=submit.stepPlan(false,false,4,false);
  assert.equal(fallback.filter(x=>x==='scatter').length,5);
  assert.ok(!fallback.includes('candidates')&&!fallback.includes('decide'));
});

test('단일 구축의 연결 목록만 누적합을 생략하고 일반 경로와 재구축에는 기존 정렬을 쓴다',()=>{
  const linked=submit.stepPlan(true,true,4,true,true);
  assert.deepEqual(linked.slice(0,5),['selectDt','predict','countCells','candidates','density']);
  assert.equal(linked.includes('scan'),false);
  assert.equal(linked.includes('scatter'),false);
  for(const [list,reuse,enabled] of [[true,true,false],[true,false,true],[false,false,true]]){
    const sorted=submit.stepPlan(list,reuse,4,true,enabled);
    assert.deepEqual(sorted.slice(2,5),['countCells','scan','scatter']);
    assert.equal(sorted.filter(s=>s==='markList').length,reuse?1:5);
  }
});

test('각 모드의 상한을 지키며 P95와 표시 예산으로 느린 묶음을 줄이고 회복한다',()=>{
  assert.equal(typeof batch.batchSizer,'function');
  const size=batch.batchSizer(24);
  assert.equal(size.next(),24);
  for(let i=0;i<6;i++)size.add({fixed:3,variable:32,count:16});
  assert.equal(size.next(),15);
  for(let i=0;i<32;i++)size.add({fixed:1,variable:3,count:16});
  assert.equal(size.next(),24);
  size.reset();assert.equal(size.next(),24);
  const precise=batch.batchSizer(16);
  for(let i=0;i<6;i++)precise.add({fixed:45,variable:4,count:8});
  assert.equal(precise.next(),1);
  assert.equal(precise.next(200),16);
});

test('진단은 입자 수 구간별 대기 시간과 패스 시간을 합치지 않는다',()=>{
  const p=profiler(true);
  p.add({wait:4},1023);p.add({wait:9},1024);
  assert.equal(p.report().byPopulation?.[0]?.wait?.median,4);
  assert.equal(p.report().byPopulation?.[1024]?.wait?.median,9);
  assert.equal(p.report().wait.median,6.5);
  assert.equal(p.report().wait.total,13);
});

test('이웃 행의 상위 비트는 동일 위치의 차단 표시로 예약한다',()=>{
  assert.equal(neighbors.inactiveBit,2**31);
  assert.equal(neighbors.location(4999,95,5000),509999);
});

test('정밀 모드의 병렬 후보 행은 한 묶음 출생 상한까지 포함하고 직렬 대체 경로를 유지한다',()=>{
  assert.equal(typeof submit.rowDispatch,'function');
  const args={capacity:5000,n:301,d:.004,mode:'precision',model:'pbf',cups:[{},{}]};
  const pipelines={parallelRows:{},parallelDensity:{},parallelCorrect:{}};
  const dispatch=(s,n,linked)=>submit.rowDispatch(s,n,linked,pipelines);
  for(const key of Object.keys(pipelines)){
    assert.equal(submit.rowDispatch(args,16,true,{...pipelines,[key]:null}),0);
  }
  assert.equal(dispatch(args,16,true),108);
  assert.equal(dispatch({...args,n:1792},32,true),512);
  assert.equal(dispatch({...args,n:1793},32,true),0);
  assert.equal(dispatch({...args,n:4999},32,true),0);
  for(const extra of [{model:'dfsph'},{mode:'legacy'},{cups:[{shape:true},{}]},{indirect:true},{partialRows:true},{stableCells:true},{d:.005},{reuseSteps:false},{adaptive:false},{cacheVisits:false}]){
    assert.equal(dispatch({...args,...extra},16,true),0);
  }
  assert.equal(dispatch(args,16,false),0);
});

test('후보 행을 병렬 처리해도 밀도와 위치 보정은 입자마다 한 번씩 확정한다',()=>{
  assert.equal(typeof submit.parallelStage,'function');
  assert.deepEqual(submit.parallelStage('candidates',108),['parallelRows',108]);
  assert.deepEqual(submit.parallelStage('density',109),['parallelDensity',28]);
  assert.deepEqual(submit.parallelStage('correct',109),['parallelCorrect',28]);
  assert.equal(submit.parallelStage('density',0),null);
  assert.equal(submit.parallelStage('finish',108),null);
});
