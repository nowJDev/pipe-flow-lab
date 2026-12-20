// 실시간 급수의 계측, 승인 경계, 이웃, 제어 경합을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {profiler} from '../src/simulation/liquid/gpu/profile.js';
import * as B from '../src/simulation/liquid/gpu/batch.js';
import * as N from '../src/simulation/liquid/gpu/neighbors.js';
import * as R from '../src/simulation/liquid/gpu/resume.js';
import {experiment,control} from '../src/simulation/liquid/engine.js';
import {homes} from '../src/simulation/liquid/controls.js';

test('양자화와 누락을 구분하고 실패 비용을 포함한다',()=>{
  const p=profiler(true);
  const key={epoch:1,jobId:1,batchId:1,baseStep:0,throughSeq:0,configRevision:0};
  p.recordBatch(key,{n:100,requestedSteps:4,acceptedSteps:2,gpuNs:0});
  p.recordBatch({...key,batchId:2},{n:100,requestedSteps:4,acceptedSteps:0,retryMs:3});
  p.recordBatch({...key,epoch:0},{n:100,requestedSteps:4,acceptedSteps:4});
  const a=p.report().batches[0];
  assert.equal(a.effective,.25);assert.equal(a.quantized,1);assert.equal(a.retryMs,3);
  assert.equal(a.measured,1);
});
test('GPU 시각이 호스트 승인보다 먼저 오면 같은 시작 입자 구간에 남긴다',async t=>{
  const defaults={GPUBufferUsage:{},GPUMapMode:{READ:1}};
  for(const [k,v] of Object.entries(defaults)){
    const old=globalThis[k];
    globalThis[k]=v;
    t.after(()=>{if(old===undefined)delete globalThis[k];else globalThis[k]=old;});
  }
  const p=profiler(true,{features:new Set(['timestamp-query']),createQuerySet:()=>({}),
    createBuffer:()=>({async mapAsync(){},getMappedRange:()=>new BigUint64Array([100n,100n]).buffer,unmap(){}})});
  const trace=p.trace(1023,true);
  trace.pass({beginComputePass(){}},'step');trace.read();
  await new Promise(resolve=>setImmediate(resolve));
  p.recordBatch({epoch:0,batchId:1},{n:1023,requestedSteps:1,acceptedSteps:1});
  assert.equal(p.report().batches[0].quantized,1);
});
test('빠르지만 화면 지연이 큰 후보와 재시도 비용을 제외한다',()=>{
  const history=[12,20,28,32].flatMap(cap=>Array.from({length:20},()=>({
    cap,simulatedUs:cap*900,elapsedMs:10,retryMs:cap===28?10:0,p95:cap===32?39:20
  })));
  assert.equal(B.chooseBatch(history,50000,false).cap,20);
  assert.ok(B.chooseBatch(history,50000,true).cap<=8);
  assert.ok(B.chooseBatch(history,1,false).count===1);
});
test('승인 접두부는 최초 실패에서 끝난다',()=>{
  const ok={us:100,flags:0,n:1,sum:1,peak:.01,shift:.01};
  for(const bad of [{peak:.021},{shift:NaN},{id:0},{us:0},{flags:5}]){
    const info=B.approvalPrefix([ok,ok,{...ok,...bad},ok,ok],500);
    assert.equal(info.validPrefix,2);assert.equal(info.elapsedUs,200);
  }
});
test('제출 전 인코더 오류에도 두 승인 슬롯을 모두 반환한다',async()=>{
  const {createSubmit}=await import('../src/simulation/liquid/gpu/submit.js');
  const s={capacity:50,cups:homes(['glass','glass']),n:0,d:.005};
  const device={queue:{},createCommandEncoder(){throw Error('인코더 중단');}};
  const submit=createSubmit({s,device,buffer:()=>({}),staging:()=>({mapState:'unmapped'}),
    valid(){},getRead:()=>0,profile:profiler(false)});
  for(const batchId of [1,2,3]){
    const key={batchId,budgetUs:2000,size:2};
    await assert.rejects(submit(key,()=>key),/인코더 중단/);
  }
});
test('읽기 슬롯은 매핑이 끝나기 전에는 다른 작업에 빌려주지 않는다',()=>{
  const q=R.readSlots([1,2]),a=q.take(),b=q.take();
  assert.equal(q.take(),null);b.map();b.release();assert.equal(q.take().buffer,2);
  assert.throws(()=>a.release());a.map();a.release();assert.throws(()=>a.release());
});
test('생성과 삭제 후 이웃은 양방향이며 이동과 상한 초과 시 전체 갱신한다',()=>{
  const a=N.refreshRows(null,[[0,0,0],[5,0,0]],1,[1,2]);
  const b=N.refreshRows(a,[[0,0,0],[5,0,0],[1,0,0]],1,[1,2,3]);
  assert.deepEqual(b.rows,[[2],[],[0]]);assert.equal(b.updated,2);
  assert.deepEqual(N.refreshRows(b,[[5,0,0],[1,0,0]],1,[2,3]).rows,[[],[]]);
  assert.equal(N.refreshRows(a,Array.from({length:98},()=>[0,0,0]),1,Array.from({length:98},(_,i)=>i)).rows,null);
});
test('수동 조작과 중지 시 이전 이송 목적지를 폐기하며 중복 이송은 무시한다',()=>{
  const s=experiment({cups:homes(['glass','beaker']),capacity:100,d:.005,fill:5});
  control(s,{seq:1,id:0,action:'transfer'});
  control(s,{seq:2,id:1,action:'transfer'});
  assert.equal(s.action.from,0);
  s.targets[0]=s.action.points[0];
  control(s,{seq:3,id:1,pose:{...s.cups[1],x:.1}});
  assert.deepEqual(s.targets[0],s.cups[0]);assert.equal(s.action,null);
});
test('자동 이송의 짧은 예측은 승인 자세와 시계를 건드리지 않고 시간 예산을 지킨다',async()=>{
  const {motionWindow}=await import('../src/simulation/liquid/motion.js');
  const s=experiment({cups:homes(['glass','beaker']),capacity:100,d:.005,fill:5});
  control(s,{seq:1,id:0,action:'transfer'});
  const old=structuredClone(s.cups);
  const window=motionWindow(s,9000);
  assert.ok(window.frames.length>=2&&window.us*window.frames.length<=9000);
  assert.deepEqual(s.cups,old);assert.equal(s.step,0);assert.equal(s.time,0);
  assert.ok(window.frames[1][0].y>window.frames[0][0].y);
  assert.equal(motionWindow({...s,pour:true},9000),null);
});
test('비어 있는 컵의 따르기는 급수를 중단하거나 무의미한 동작을 시작하지 않는다',()=>{
  const s=experiment({cups:homes(['glass','beaker']),capacity:100,d:.005,fill:0});
  control(s,{seq:1,id:0,action:'transfer',requireContent:true});
  assert.equal(s.action,undefined);assert.match(s.block,/비어/);
});
test('수도꼭지는 선택한 컵의 실제 입구 위치 X·Z를 따라간다',async()=>{
  const {inletFor}=await import('../src/simulation/liquid/controls.js');
  const {prepare}=await import('../src/simulation/liquid/engine.js');
  const cups=homes(['glass','beaker']);cups[1].z=.064;
  const setup=inletFor(cups[1]);
  assert.equal(setup.nozzleZ,.064);assert.equal(setup.nozzle,.08);
  const s=experiment({cups,capacity:10,d:.005,fill:0,rate:50,...setup});
  control(s,{seq:1,inlet:{pour:true}});prepare(s);
  assert.ok(s.n&&Math.abs(s.z[0]-.064)<.008);
});
test('급수와 자동 이송을 빠르게 교차 클릭해도 밸브가 다시 열리지 않는다',()=>{
  const s=experiment({cups:homes(['glass','beaker']),capacity:100,d:.005,fill:5});
  control(s,{seq:1,id:0,action:'transfer'});
  control(s,{seq:2,inlet:{pour:true,rate:100}});
  assert.equal(s.pour,false);
});
test('실제·모의 급수가 다른 Worker에서 실행되거나 CPU 대체되면 승격하지 않는다',async()=>{
  const {qualifySeries}=await import('../src/simulation/liquid/qualification.js');
  const rows=Array.from({length:5},()=>({worker:'a',backend:'WebGPU 상주',safe:true,pass:true}));
  for(const change of [{worker:'b'},{backend:'CPU'}]){
    const sim=rows.map((r,i)=>i===2?{...r,...change}:r);
    assert.equal(qualifySeries(rows,sim,{pass:true}).pass,false);
  }
});