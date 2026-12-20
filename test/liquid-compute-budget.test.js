// 급수 전후의 실제 비용, 입자 교환, 시간층과 비동기 판독의 경계를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as metrics from '../src/simulation/liquid/gpu/profile.js';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {mixedExperiment,mixedControl,mixedAdvance,mixedCheckpoint,mixedAdvanceGpu,mixedSnapshot,restoreMixed} from '../src/simulation/liquid/mixed.js';
import {partition} from '../src/simulation/liquid/gpu/multirate.js';
import {readSlots} from '../src/simulation/liquid/gpu/resume.js';
import {rowDispatch} from '../src/simulation/liquid/gpu/submit.js';

test('급수와 정착의 반려·진행률 차를 새 구간까지 세고 세대 변경과 역전은 거절한다',()=>{
  const p=metrics.profiler(false);
  const key={epoch:1,batchId:1,jobId:3};
  const log=(batchId,phase,n,rejected)=>p.recordAttempt({...key,batchId},{phase,n,rejected,accepted:2,us:800,elapsed:8});
  log(1,'supply',1000,'retry');
  log(2,'supply',1000);
  const start={jobId:3,epoch:1,time:1,approvedAtMs:2,attempts:p.attempts()};
  log(3,'settle',1000);
  log(4,'settle',1100,'late');
  log(4,'settle',1100,'late');
  log(5,'return',1100);
  log(6,'settle',1100);
  const end={...start,time:1.01,approvedAtMs:22,attempts:p.attempts()};
  const report=metrics.attemptWindow(start,end);
  assert.equal(report.count,4);
  assert.equal(report.rejected,1);
  assert.equal(report.rejectRate,.25);
  assert.ok(Math.abs(report.ratio-.5)<1e-8);
  assert.equal(report.bins['settleSupply/1024'].reasons.late,1);
  assert.equal(report.bins['settleReturn/1024'].accepted,2);
  assert.equal(metrics.attemptWindow(end,start),null);
  assert.equal(metrics.attemptWindow(start,{...end,epoch:2}),null);
  assert.equal(metrics.attemptWindow(start,{...start,approvedAtMs:30}).rejectRate,null);
});

const fixture=(fill=0)=>mixedExperiment({cups:homes(['glass','honeycomb']),capacity:2048,model:'pbf',fill});
test('넓은 컵만 급수할 때 굵은 간격을 허용하며 좁은 컵으로 바꾸면 첫 스텝부터 세밀하게 제한한다',()=>{
  const s=fixture();
  mixedControl(s,{seq:1,inlet:{...inletFor(s.cups[0]),rate:50,pour:true}});
  const coarse=mixedAdvance(s);
  mixedControl(s,{seq:2,inlet:{...inletFor(s.cups[1]),rate:50,pour:true}});
  const fine=mixedAdvance(s);
  assert.ok(coarse>fine);
  assert.ok(s.fine.n>0&&s.coarse.n>0);
  assert.equal(s.mixedStats.reservedUnits,s.fine.n+8*s.coarse.n);
  assert.ok(Math.abs(s.requestedMl-s.created*s.unit-s.remainder)<1e-8);
});

test('혼합 노즐을 교체하고 복구해도 양쪽 컵의 정량 요청과 이월은 섞이지 않는다',()=>{
  let s=fixture();
  for(const [seq,cup,pl] of [[1,0,200000000],[2,1,50000000],[3,0,50000000]]){
    mixedControl(s,{seq,dose:{id:seq,cup,pl},inlet:{...inletFor(s.cups[cup]),rate:50,pour:true}});
    for(let k=0;k<8&&s.pour;k++)mixedAdvance(s);
    assert.equal(s.pour,false);
    const {supply}=mixedSnapshot(s,new ArrayBuffer(s.n*64));
    assert.equal(supply.dose.left,0);
    assert.ok(Math.abs(supply.requestedMl-supply.createdMl-supply.remainderMl-supply.heldMl)<1e-8);
    s=restoreMixed(mixedCheckpoint(s));
  }
  assert.equal(s.created,19);
  assert.equal(s.requestedMl,.3);
  assert.equal(s.carries[1],.003125);
});

test('검증 실패한 분할은 배열·계보·단면과 스텝까지 원상복구한다',async()=>{
  const s=fixture(.125),c=s.coarse;
  c.x[0]=s.cups[1].x;c.y[0]=s.cups[1].y+s.cups[1].bounds[4]+.015;
  c.z[0]=s.cups[1].z;c.inv.place[0]=0;c.inv.counts=[1,0,0,0];
  s.inv.counts=[8,0,0,0];
  s.auditGpu=true;
  const initial=mixedCheckpoint(s);
  await assert.rejects(mixedAdvanceGpu(s,.001,{check(){throw Error('배치 오류');}},false),/배치 오류/);
  assert.deepEqual(mixedCheckpoint(s),initial);
});

test('이전 세대의 저빈도 이력으로 벽이나 새 급수 입자를 재우지 않는다',async()=>{
  const {experiment}=await import('../src/simulation/liquid/engine.js');
  const {add}=await import('../src/simulation/liquid/particles.js');
  const {measure}=await import('../src/simulation/liquid/inventory.js');
  const s=experiment({cups:homes(['glass','glass']),model:'pbf',fill:0,d:.005,capacity:1000});
  const cup=s.cups[0];
  for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)for(let k=-2;k<=2;k++)
    add(s,cup.x+i*.0051,cup.y+.03+j*.0051,cup.z+k*.0051);
  measure(s);
  s.quiet=partition(s,{h:500}).next;
  assert.equal(partition(s,{h:500}).region[62],2);
  s.layoutRevision=1;
  assert.equal(partition(s,{h:500}).region[62],0);
  s.layoutRevision=0;
  s.pour=true;s.rate=50;s.nozzle=cup.x;s.nozzleZ=0;s.height=cup.y+.036;
  assert.equal(partition(s,{h:500}).region[62],0);
});

test('짧은 행과 긴 행은 실험 선택 시에만 별도 작업 그룹으로 보낸다',()=>{
  const pipelines={parallelRows:true,parallelDensity:true,parallelCorrect:true};
  const s={n:4096,capacity:20000,mode:'realtime',model:'pbf',d:.0025,specialBatch:true,parallelPBF:true,cups:[],rowPeak:64};
  assert.ok(rowDispatch(s,16,true,pipelines)>0);
  assert.equal(rowDispatch({...s,rowPeak:8,adaptiveRows:true},16,true,pipelines),0);
  assert.ok(rowDispatch({...s,n:9000,adaptiveRows:true},16,true,pipelines)>0);
});

test('판독 취소 이후 늦게 끝나는 매핑은 슬롯을 다시 넘겨주거나 다음 결과를 해제하지 않는다',async()=>{
  let resolve,calls=0;
  const pool=readSlots([{unmap(){calls++;}}]),a=pool.take();
  const pending=a.wait(new Promise(r=>{resolve=r;}));
  a.cancel();
  assert.equal(pool.take(),null);
  resolve();
  await assert.rejects(pending,/취소/);
  const b=pool.take();
  assert.ok(b);
  a.cancel();
  assert.equal(pool.take(),null);
  assert.equal(calls,1);
  b.cancel();
});

test('감사 읽기에서 동시에 한 버퍼가 실패해도 다른 쪽 매핑 중에는 슬롯을 재사용하지 않는다',async()=>{
  let finish;
  const pool=readSlots([{}]),slot=pool.take();
  const slow=new Promise(resolve=>{finish=resolve;});
  const pending=slot.wait([slow,Promise.reject(Error('손실'))]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pool.take(),null);
  finish();
  await assert.rejects(pending,/손실/);
  assert.ok(pool.take());
});

test('현재 묶음의 판독 중에는 다음 계산이 원본을 덮어쓸 수 없다',async t=>{
  if(!globalThis.GPUMapMode){
    globalThis.GPUMapMode={READ:1};
    t.after(()=>{delete globalThis.GPUMapMode;});
  }
  const {createSubmit}=await import('../src/simulation/liquid/gpu/submit.js');
  let complete,submissions=0;
  const staging=()=>({mapState:'unmapped',mapAsync:()=>new Promise(resolve=>{complete=resolve;})});
  const encoder={copyBufferToBuffer(){},finish(){}};
  const device={queue:{writeBuffer(){},submit(){submissions++;}},createCommandEncoder:()=>encoder};
  const s={capacity:32,n:0,cups:[],d:.005,rate:50,unit:.125,remainder:0};
  const profile={trace:()=>({pass:()=>({setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}}),
    cancel(){},resolve(){},read(){}}),recordAttempt(){},add(){}};
  const run=createSubmit({s,device,profile,points:[],buffer:()=>({}),staging,pipelines:{},groups:[],valid(){},
    uniforms:()=>[],getRead:()=>0});
  const a={size:1,budgetUs:2000,batchId:1},b={...a,batchId:2};
  let current=a;
  const submitted=run(a,()=>current);
  const second=run(b,()=>b);
  assert.equal(submissions,1);
  await assert.rejects(second,/승인 대기/);
  current=b;
  complete();
  await assert.rejects(submitted,/취소된/);
});
