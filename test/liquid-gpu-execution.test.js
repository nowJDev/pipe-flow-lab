// 경량 묶음 계측과 실패 비용, 판독량 및 동작별 실행 상한을 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {profiler} from '../src/simulation/liquid/gpu/profile.js';

test('실패 시간은 보존하고 승인된 모의 시간만 한 번 반영한다',()=>{
  const p=profiler(false);
  const key={epoch:0,batchId:2,jobId:1,baseStep:9,throughSeq:1,layoutRevision:2,configRevision:1};
  const row={phase:'supply',n:1820,requested:32,cap:16,submitted:12,accepted:8,us:2300,bytes:8192,wait:4};
  p.recordAttempt(key,{...row,rejected:'시간 간격'});
  p.recordAttempt({...key,batchId:3},row);
  p.recordAttempt({...key,batchId:3},row);
  p.recordAttempt({...key,batchId:4,probing:true},row);
  const stat=p.attempts()['supply/1024'];
  assert.equal(stat.us,2300);
  assert.equal(stat.accepted,8);
  assert.equal(stat.submitted,24);
  assert.equal(stat.wait,8);
  assert.equal(stat.bytes,16384);
  assert.equal(stat.reasons['시간 간격'],1);
  p.reset();
  assert.deepEqual(p.attempts(),{});
});

test('예행의 과도한 부하는 실제 초기량을 유지하며 차선 부하 선택 사유를 남긴다',async()=>{
  const {probeSeed}=await import('../src/simulation/liquid/gpu/probe.js');
  const {homes}=await import('../src/simulation/liquid/controls.js');
  const s={cups:homes(['glass','honeycomb']),fill:0,model:'pbf',mode:'legacy',d:.0025,capacity:700};
  const choices=[];
  assert.equal(probeSeed(s,choices).fill,10);
  assert.deepEqual(choices,[{fill:20,reason:'한도 초과'},{fill:10,reason:'배치 성공'}]);
  assert.equal(s.fill,0);
});

test('거리장은 자세를 무시하되 간격과 치수가 다르면 분리하고 예산 내에서 교체한다',async()=>{
  const {fieldSpec,fieldCache}=await import('../src/simulation/liquid/gpu/field-cache.js');
  const c={type:'glass',H:.08,R:.04,base:.004};
  const key=fieldSpec(c,.005).key;
  assert.equal(fieldSpec({...c,x:.1,a:.2},.005).key,key);
  assert.notEqual(fieldSpec(c,.0025).key,key);
  assert.notEqual(fieldSpec({...c,R:.03},.005).key,key);
  const cylinder={...c,profile:[[0,.04],[.08,.04]]};
  assert.equal(fieldSpec(cylinder,.005).analytic,true);
  assert.equal(fieldSpec({...cylinder,rimRadius:.001},.005).analytic,false);
  assert.notEqual(fieldSpec({...cylinder,rimRadius:.001},.005).key,fieldSpec(cylinder,.005).key);
  assert.equal(fieldSpec({...cylinder,profile:[[0,.039],[.08,.04]]},.005).analytic,false);
  const cache=fieldCache(16);
  for(const k of ['a','b'])cache.put(k,{data:new Uint8Array(8)});
  const a=cache.get('a');
  cache.put('c',{data:new Uint8Array(8)});
  assert.equal(cache.get('b'),undefined);
  assert.equal(cache.bytes,16);
  assert.equal(cache.get('a'),a);
  assert.equal(cache.put('d',{data:new Uint8Array(17)}),false);
});

test('슬롯 재배치 이전 결과는 거부하고 연속 감사 시 입자 반경이 있어야 한다',async()=>{
  const {sameBatch,auditSegments}=await import('../src/simulation/liquid/gpu/batch.js');
  assert.equal(sameBatch({layoutRevision:1},{layoutRevision:2}),false);
  assert.throws(()=>auditSegments([],new ArrayBuffer(0),80,{continuous:true}),/반경/);
});

test('고정 요청, 예행, 자동 선택에서 시간과 자세 슬롯이 공통 상한이다',async()=>{
  const {batchWindow}=await import('../src/simulation/liquid/gpu/batch.js');
  const state={n:1024,specialBatch:true,pour:true};
  assert.equal(batchWindow(state,32,20000,350).count,16);
  assert.equal(batchWindow(state,32,500,350).count,2);
  assert.equal(batchWindow(state,32,0,350).count,0);
  assert.equal(batchWindow(state,32,20000,350,2).count,2);
  assert.equal(batchWindow({...state,n:9000},32,20000,350,32,true).count,16);
  assert.equal(batchWindow({...state,action:{points:[{a:1.8}]}},32,20000,350,32,true).count,8);
});

test('출생 시 반대편 이웃도 누적 변위 기준점으로 계산하고 셀 교차를 반영한다',async()=>{
  const {refreshRows}=await import('../src/simulation/liquid/gpu/neighbors.js');
  const prev=refreshRows(null,[[.1,0,0],[2.37,0,0]],1,[0,1]);
  const now=refreshRows(prev,[[.2,0,0],[2.43,0,0],[.04,0,0]],1,[0,1,2]);
  assert.equal(now.position[0][0],.1);
  assert.equal(now.position[1][0],2.43);
  for(const [i,row] of now.rows.entries())for(const j of row)assert.ok(now.rows[j].includes(i));
});

test('특수 형상의 단면 사건 예약 초과와 잘린 응답은 승인하지 않는다',async()=>{
  const {readbackLayout,readbackEvents}=await import('../src/simulation/liquid/gpu/submit.js');
  const zero=readbackLayout(true,0);
  assert.equal(zero.stride,768);
  assert.equal(readbackLayout(false,0).stride,512);
  for(const n of [0,7,8,9]){
    const layout=readbackLayout(true,8);
    const row={w:new Uint32Array(layout.stride/4)};
    row.w[14]=n;
    if(n<=8)assert.equal(readbackEvents([row],layout),n);
    else assert.throws(()=>readbackEvents([row],layout),e=>e.reserve>=9);
  }
  assert.throws(()=>readbackEvents([{w:new Uint32Array(127)}],zero));
});

test('따르기 중 노즐 주변 257번째 입자를 단면 재고로 읽지 않고 재급수에 전체 위치를 요청한다',async()=>{
  const {cacheInlet}=await import('../src/simulation/liquid/gpu/batch.js');
  const s={n:300,pour:false,x:new Float32Array(300),y:new Float32Array(300),z:new Float32Array(300)};
  const counts=new Uint32Array(1104),metrics=new Float32Array(counts.buffer);
  counts[13]=256;
  for(let i=0;i<256;i++){counts[16+i*4]=i;metrics[17+i*4]=.125;}
  cacheInlet(s,counts,metrics);
  assert.equal(s.inletOverflow,false);
  assert.equal(s.x[255],.125);
  assert.equal(s.x[256],1);
  counts[13]=257;counts[1040]=256;metrics[1041]=.5;
  cacheInlet(s,counts,metrics);
  assert.equal(s.inletOverflow,true);
  assert.equal(s.x[256],1);
});
