// 단일 간격의 안전 상한과 소수 눈금 예산 및 누적 시간의 정수 보존을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,prepare,cpuStep} from '../src/simulation/liquid/engine.js';
import {add,stepMicros} from '../src/simulation/liquid/particles.js';
const empty=()=>experiment({model:'pbf',mode:'precision',capacity:5000,d:.004,cups:[]});
test('정지·고속·움직이는 벽·제트의 공통 상한과 예산 경계',()=>{
  const s=empty();
  s.g=0;
  assert.equal(stepMicros(s),4166);
  assert.equal(stepMicros(s,0,123/1e6),123);
  for(let us=1;us<=4166;us++)assert.equal(stepMicros(s,0,us/1e6),us);
  assert.equal(stepMicros(s,0,248.9999/1e6),248);
  assert.equal(prepare(s,1,.6/1e6),0);
  s.maxSpeed=2;
  assert.equal(stepMicros(s),500);
  assert.equal(stepMicros(s,2),250);
  assert.equal(stepMicros(s,0,1,.5),250);
  s.maxSpeed=Infinity;assert.throws(()=>stepMicros(s));
  s.maxSpeed=1100;assert.throws(()=>stepMicros(s));
  s.maxSpeed=0;s.pour=true;s.rate=100;
  assert.equal(stepMicros(s),2010);
});
test('현재 배열에서 속력을 다시 구하고 승인한 시간은 µs 단위로 누적한다',()=>{
  const s=empty();s.g=0;
  add(s,0,1,0,2);
  assert.equal(prepare(s),.0005);
  for(let i=0;i<100;i++)cpuStep(s,prepare(s,1,.000123));
  assert.equal(s.time,.0123);
});
test('상주 단일 스텝에서는 CPU의 오래된 속도가 GPU 상한을 지우지 않는다',()=>{
  const s=empty();add(s,0,1,0,0);s.maxSpeed=2;
  assert.equal(prepare(s,1,1,true),.0005);
});

test('안정 상한 직후의 짧은 마지막 구간을 GPU와 같은 정수 규칙으로 나눈다',()=>{
  const state={d:.004,g:9.81,maxSpeed:0,pour:false};
  assert.equal(stepMicros(state,0,.004167),2083);
  assert.equal(stepMicros(state,0,.008331),4165);
  assert.equal(stepMicros(state,0,.008332),4166);
});
