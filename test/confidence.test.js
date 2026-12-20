// 진행 상태와 독립된 근거별 판정 및 오래된 작업 차단을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {assess} from '../src/guide/confidence.js';

const flow={channel:'flow',jobId:7,status:'converged',diagnostics:{coverage:.846,valid:846,exposed:1000}};
const value=(s,id)=>s.axes.find(a=>a.id===id);
test('수렴, 결측, 비교 불가, 하중과 벽면 목표 미달은 별개다',()=>{
  const a=assess(flow);
  assert.equal(value(a,'solve').status,'pass');
  assert.equal(value(a,'vertices').value,84.6);
  assert.equal(value(a,'wall').status,'unknown');
  const s={...flow,diagnostics:{rows:[{loadStatus:'pass'}],surfaceStudy:{mode:'wall',coverage:.98,
    status:'incomparable',mae:.008,reason:'부품 면적 89.9%'}}};
  assert.equal(value(assess(s),'wall').status,'incomparable');
  Object.assign(s.diagnostics.surfaceStudy,{mae:.020035,status:'fail',reason:''});
  const b=assess(s);
  assert.equal(value(b,'loads').status,'pass');
  assert.equal(value(b,'wall').status,'fail');
  assert.equal(assess(s,{jobId:8}),null);
  assert.equal(assess({...s,planEpoch:1},{revision:2}),null);
});
test('급수량을 만족해도 미측정 누수와 표시 미달은 남는다',()=>{
  const s=assess({channel:'liquid',totals:{leaks:null,residual:0},qualification:{
    quantity:true,ml:300,display:{basic:false,p95:40},pace:true,progress:1}});
  assert.equal(value(s,'volume').status,'pass');
  assert.equal(value(s,'leak').status,'unknown');
  assert.equal(value(s,'display').status,'fail');
  assert.equal(value(s,'balance').value,0);
});
test('압력 데모의 0은 유효한 값이고 미선택과 구별된다',()=>{
  const s=assess({channel:'pipe',field:'pressureDemo',source:{u:.5},point:0,ready:true});
  assert.equal(value(s,'point').value,0);
  assert.equal(value(s,'prediction').status,'na');
});
test('상주 화면의 누수 초기값은 검사 결과가 아니다',()=>{
  const s=assess({channel:'liquid',resident:true,totals:{leaks:0,residual:0}});
  assert.equal(value(s,'leak').status,'unknown');
  assert.equal(value(s,'leak').value,null);
});
test('상위 격자가 거절되면 직전 벽면 통과를 현재 비교 결과로 쓰지 않는다',()=>{
  const s=assess({...flow,diagnostics:{rejection:'메모리 한도 초과',
    surfaceStudy:{mode:'wall',status:'pass',mae:.004,coverage:.99}}});
  assert.equal(value(s,'wall').status,'incomparable');
  assert.equal(value(s,'wall').value,null);
  assert.match(value(s,'wall').reason,/메모리/);
});
test('경계 중간점 대체율은 부품 교점 누락과 따로 표시한다',()=>{
  const s=assess({...flow,diagnostics:{unresolvedIds:['spoiler'],fallbackLinks:2,boundaryLinks:25}});
  assert.equal(value(s,'links').status,'partial');
  assert.equal(value(s,'fallback').value,8);
  assert.equal(value(s,'fallback').status,'diagnostic');
});
test('일반 재생의 진행률과 실제 6초 시험 결과를 섞지 않는다',()=>{
  const s=assess({channel:'liquid',clock:{pace:.83},frameP95:25});
  assert.equal(value(s,'playback').value,83);
  assert.equal(value(s,'pace').status,'unknown');
  assert.equal(value(s,'display').status,'diagnostic');
});
test('새 액체 작업을 준비할 때는 이전 수지나 급수 판정을 재사용하지 않는다',()=>{
  const s=assess({channel:'liquid',jobId:3,initializing:true,totals:{residual:0}});
  assert.deepEqual(s.axes.map(a=>[a.title,a.status]),[['장치 준비','running']]);
});

test('배관 원본 범위, 전송 오차 및 한 각도의 경계 손상을 독립 검출한다',async()=>{
  const {createFullField,createField,metrics,inspectPipe}=await import('../src/simulation/pipe/solver.js');
  const {makeGrid}=await import('../src/simulation/pipe/geometry.js');
  const grid=makeGrid('straight');
  for(const [base,peak] of [[-9999.99,9999.99],[-.02,-.01],[9999.98,9999.99]]){
    const config={...metrics.temperature,base,peak};
    const source={u:.01,v:.25};
    const field=createFullField(grid,config);
    field.source(source.u,source.v);
    field.step(4);
    const sent=Float32Array.from(field.values);
    const read=()=>inspectPipe(grid,field,config,source,sent);
    const result=()=>assess({channel:'pipe',source,ready:true,checks:read()});
    const record=result();
    assert.equal(value(record,'point').value,peak);
    for(const id of ['range','left','right','transfer'])assert.equal(value(record,id).status,'pass');
    sent[11]=Math.fround(peak);
    assert.equal(value(result(),'transfer').status,'fail');
    field.values[11]=peak;
    assert.equal(value(result(),'left').status,'fail');
    assert.equal(value(result(),'right').status,'pass');
    assert.equal(value(result(),'range').status,'pass');
    field.values[11]=NaN;
    assert.equal(read().finite,false);
    assert.equal(value(result(),'range').status,'error');
    const local=createField(grid,config);
    local.source(source.u,source.v);
    assert.equal(inspectPipe(grid,local,config,source).left,null);
  }
});

import {comparison,evidenceRecord} from '../src/guide/record.js';
test('수치 조건의 키 순서와 표시 변경은 무시하고 누락·다른 단위·기록 혼용을 거부한다',()=>{
  const x={channel:'liquid',jobId:1,conditions:{mm:5,unit:'mL',fill:0,device:'CPU'},lineRevision:1};
  const a=evidenceRecord(x,[{id:'water',value:0},{id:'missing',value:NaN,status:'pass'}]);
  const b=evidenceRecord({...x,conditions:{unit:'mL',fill:0,device:'GPU',mm:5},lineRevision:2},[]);
  assert.equal(comparison(a,b,'device'),true);
  assert.equal(comparison(a,b),false);
  assert.equal(comparison(a,{...b,origin:'recorded'},'device'),false);
  assert.equal(comparison(a,{...b,conditions:{...b.conditions,unit:'L'}},'device'),false);
  assert.equal(comparison(a,evidenceRecord({channel:'liquid'},[])),false);
  assert.equal(a.axes[0].value,0);
  assert.equal(a.axes[1].value,null);
  assert.equal(a.axes[1].status,'unknown');
  assert.equal(JSON.parse(JSON.stringify(a)).axes[1].reason,'비유한 값');
  assert.equal(assess({...flow,origin:'recorded'}),null);
  assert.equal(assess({...flow,generation:1},{generation:2}),null);
});
