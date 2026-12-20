// 페이지 격리와 계산 장치의 독립성, 다른 실행 근거의 혼용을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {evidenceRecord,comparison} from '../src/guide/record.js';

test('P39 페이지 격리와 GPU API를 독립 판정한다',async()=>{
  const {capabilities}=await import('../src/runtime-support.js');
  for(const isolated of [true,false])for(const gpu of [true,false]){
    const env={crossOriginIsolated:isolated,isSecureContext:true,Worker:Function,
      navigator:{gpu:gpu?{requestAdapter(){}}:undefined},SharedArrayBuffer,WebAssembly,Atomics};
    const result=capabilities(env);
    assert.equal(result.shared,isolated);
    assert.equal(result.gpu,gpu);
    assert.equal(capabilities({...env,isSecureContext:false}).gpu,false);
    assert.equal(capabilities({...env,Worker:null}).shared,false);
  }
});

test('P40 같은 실행 축과 코드에서만 비교하고 원본 0과 누락을 구분한다',()=>{
  const state={channel:'flow',testId:'car',codeVersion:'a',geometryKey:'body',seed:0,backend:'cpu',
    requested:{requestedBackend:'auto'},conditions:{model:'car',angle:0},repeat:0};
  const row=evidenceRecord(state,[{id:'cl',value:0,unit:'',sampleCount:0,status:'pass'}]);
  assert.equal(row.requestedDevice,'auto');
  assert.equal(row.appliedDevice,'cpu');
  assert.equal(row.axes[0].denominator,0);
  assert.equal(row.seed,0);
  assert.equal(row.repeat,0);
  assert.equal(row.approvedAtMs,null);
  assert.equal(comparison(row,evidenceRecord(state,[])),true);
  for(const edit of [{codeVersion:'b'},{geometryKey:'wing'},{testId:'other'},{seed:1},{backend:'webgpu'}])
    assert.equal(comparison(row,evidenceRecord({...state,...edit},[])),false);
  assert.equal(comparison(row,{...row,schemaVersion:2}),false);
});

test('원자료 통합 판정은 293.952 mL와 누락 회차를 통과로 반올림하지 않는다',async()=>{
  const {supplyReport,transferReport}=await import('../scripts/check-roadmap.mjs');
  const row={kind:'real',index:1,mm:4,mode:'precision',time:5.88,created:4593,safe:true,
    backend:'WebGPU 상주',ml:293.952,remainder:.048,display:{fps:60,p95:20},pass:true};
  const report=supplyReport({mm:4,rows:[row]});
  assert.equal(report.passed,0);
  assert.equal(report.status,'incomparable');
  assert.equal(transferReport({rows:[]}).status,'incomparable');
});

test('원자료의 거절 분류를 임의로 바꿔 이송 성공률을 높일 수 없다',async()=>{
  const {transferReport}=await import('../scripts/check-roadmap.mjs');
  const rows=Array.from({length:784},(_,id)=>({id,a:String(id),b:'glass',status:'unavailable'}));
  Object.assign(rows[0],{status:'passed',passed:true,initialMl:1,receivedMl:1,returned:true,residual:0,leaks:0});
  assert.equal(transferReport({mm:5,fill:1,rows}).status,'incomparable');
});

test('기기 식별자와 누락값이 바뀌면 같은 코드도 실측을 섞지 않는다',async()=>{
  const state={channel:'flow',codeVersion:'abc',conditions:{angle:45},backend:'webgpu'};
  const a=evidenceRecord({...state,diagnostics:{deviceId:'group1'}},[]);
  assert.equal(comparison(a,{...a,deviceId:'group2'}),false);
  const {supplyReport}=await import('../scripts/check-roadmap.mjs');
  const request={device:'resident',worker:'sample.js',fill:0,height:.17,rate:50,nozzle:-.08,seed:17,
    capacity:3000,stableCells:false,reuseSteps:true,indirect:false};
  const row={mm:5,mode:'realtime',request,backend:'WebGPU 상주',safe:true,adaptive:true,
    time:6,created:2400,ml:300,remainder:0,peak:.01,leaks:0,level:.05,steps:9000,
    display:{fps:45,p95:31},elapsedMs:6000,timeline:{cumulativeMl:[50,100,150,200,250,300]}};
  const audit={...row,index:1,kind:'audit',time:.25,ml:12.5,created:100};
  const rows=['real','sim'].flatMap(kind=>Array.from({length:6},(_,index)=>({...row,index,kind})));
  rows.push(audit,{...audit,adaptive:false},{...row,index:1,kind:'audit6'});
  const run=()=>supplyReport({mm:5,device:'resident',rows}).status;
  assert.equal(run(),'pass');
  for(const edit of [{remainder:null},{peak:null},{level:null},{request:{...request,worker:'new.js'}},
    {request:{...request,rate:60}},{request:{...request,device:'auto'}}]){
    rows[12]={...audit,...edit};
    assert.notEqual(run(),'pass',JSON.stringify(edit));
  }
});
