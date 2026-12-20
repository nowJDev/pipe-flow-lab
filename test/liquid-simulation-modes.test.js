// 액체 계산 모드별 용량과 실행 경로, 화면 세대의 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as backend from '../src/simulation/liquid/backend.js';
import * as display from '../src/simulation/liquid/gpu/resident.js';
import {homes} from '../src/simulation/liquid/controls.js';
import {particles,add} from '../src/simulation/liquid/particles.js';
import {spacingPlan} from '../src/simulation/liquid/gallery.js';

test('같은 5 mm라도 실시간 모드의 2,001번째 입자는 생성된다',()=>{
  for(const [mode,mm,capacity,count] of [['legacy',5,2000,2000],['realtime',5,3000,2400],['precision',4,5000,4687]]){
    const plan=backend.resolveMode(mode,5);
    assert.equal(plan.mm,mm);
    assert.equal(plan.capacity,capacity);
    const s=particles(plan.capacity,plan.d);
    for(let i=0;i<count;i++)assert.equal(add(s,0,0,0),i);
    if(mode==='legacy')assert.equal(add(s,0,0,0),-1);
    assert.equal(backend.remainingMl(plan,Math.floor(100/s.unit+.000001)),(capacity-Math.floor(100/s.unit+.000001))*mm**3/1000);
  }
});
test('GPU가 한도를 넘으면 동일 간격·한도의 CPU를 사용한다',()=>{
  const small={maxBufferSize:190000,maxStorageBufferBindingSize:191000};
  assert.equal(backend.resolveMode('legacy',5,small).gpu,true);
  const p=backend.resolveMode('realtime',4,small);
  assert.deepEqual([p.gpu,p.mm,p.capacity],[false,5,3000]);
  assert.match(p.reason,/CPU/);
  assert.throws(()=>backend.resolveMode('unknown',5));
  const cups=homes(['wateringCan','glass']);
  assert.equal(spacingPlan(cups,p.mm).ok,false);
  assert.ok(spacingPlan(cups,0).mm<p.mm);
});
test('실시간 모드는 계산 장치 자동 선택에도 기존 5 mm 구성과 섞이지 않는다',()=>{
  for(const device of ['auto','cpu','wasm','webgpu','resident']){
    const spec={model:'pbf',mode:'realtime',device};
    assert.equal(backend.useResident(spec,false),!['cpu','wasm'].includes(device));
    assert.equal(backend.useResident({...spec,mode:'legacy'},false),device==='resident');
    assert.equal(backend.useResident({...spec,model:'dfsph'},false),false);
  }
});
test('지난 실험·복구 세대와 뒤늦은 화면을 버리고 같은 스텝의 새 시점은 허용한다',()=>{
  const state={jobId:3,epoch:2,step:22,viewRevision:7};
  const next={...state,viewRevision:8};
  for(const bad of [{jobId:1},{epoch:1},{step:21},{viewRevision:6}]){
    assert.equal(display.currentFrame({...next,...bad},state),false);
  }
  assert.equal(display.currentFrame(next,state),true);
  assert.equal(display.currentFrame({...next,step:23},state),true);
});
test('영역별 실험은 별도로 요청한 CPU 단상 모드에서만 적용한다',()=>{
  const spec={mode:'realtime',device:'cpu',model:'pbf'};
  assert.equal(backend.multirateEnabled(spec,'1'),true);
  for(const patch of [{mode:'legacy'},{device:'resident'},{model:'dfsph'}])
    assert.equal(backend.multirateEnabled({...spec,...patch},'1'),false);
  assert.equal(backend.multirateEnabled(spec,null),false);
});

test('고정 간격이 좁은 통로와 충돌하면 두 용기에 맞는 전환을 제안한다',async()=>{
  const {planSelection}=await import('../src/simulation/liquid/gallery.js');
  const pair=homes(['spiral','wateringCan']);
  const request={mode:'precision',device:'auto',fill:0};
  const proposal=planSelection?.(request,pair,{maxBufferSize:1,maxStorageBufferBindingSize:1});
  assert.equal(proposal?.kind,'offer');
  assert.deepEqual([proposal.effective.mode,proposal.effective.mm,proposal.backend,proposal.limitingCup],['legacy',2,'cpu','B']);
  assert.equal(planSelection(request,pair.toReversed()).limitingCup,'A');
  assert.equal(planSelection({mode:'legacy',mm:4,fill:0},pair).kind,'offer');
  assert.equal(planSelection({mode:'legacy',mm:2,fill:0},pair).kind,'apply');
  assert.equal(planSelection({mode:'realtime',fill:0},homes(['horn','glass'])).kind,'apply');
  assert.equal(planSelection({...request,model:'pockets'},pair).kind,'reject');
  assert.equal(planSelection(request,[{shape:true,type:'broken'},pair[1]]).kind,'reject');
});
test('초기 배치를 줄이지 않고 모드별 입자 예산을 구분한다',async()=>{
  const {planSelection}=await import('../src/simulation/liquid/gallery.js');
  const pair=homes(['beaker','glass']);
  const p=planSelection?.({mode:'realtime',fill:100},pair);
  assert.equal(p?.remainingMl,275);
  assert.equal(planSelection({mode:'legacy',mm:5,fill:100},pair).remainingMl,150);
  assert.equal(planSelection({mode:'legacy',mm:5,fill:400},pair).kind,'reject');
  assert.equal(planSelection({mode:'legacy',mm:0,fill:400},homes(['glass','beaker'])).kind,'reject');
  assert.equal(planSelection({mode:'legacy',mm:0,fill:100},homes(['funnel','beaker'])).initial,0);
});

test('급수 예약은 정수 올림으로 검사하고 사용자가 담은 물을 보존한다',()=>{
  for(const [mode,n,required,remaining] of [['realtime',800,3200,275],['precision',1563,6251,219.968]]){
    const plan=backend.resolveMode(mode);
    const check=backend.supplyBudget(plan,n,300);
    assert.equal(check.required,required);
    assert.equal(check.remainingMl,remaining);
    assert.equal(check.fits,false);
    const edge=plan.capacity-(required-n);
    assert.ok(backend.supplyBudget(plan,edge,300).fits);
    assert.ok(!backend.supplyBudget(plan,edge+1,300).fits);
  }
});

test('상주 입자와 표시·복구 버퍼 합산 예산과 단일 할당 실패를 구분한다',()=>{
  const layout=backend.particleBuffers(5000);
  assert.equal(layout.largest,5000*102*4);
  assert.ok(layout.total>layout.largest+5000*64*6);
  assert.ok(backend.particleBuffers(5000,{maxBufferSize:400000,maxStorageBufferBindingSize:400000}).compact);
  assert.equal(backend.particleBuffers(5000,{budgetBytes:layout.total-1}).fits,false);
});
