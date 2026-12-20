// 연속 급수, 반복 정량, 이월 대상과 GPU 급수 장부를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {control} from '../src/simulation/liquid/engine.js';
import {particles} from '../src/simulation/liquid/particles.js';
import {emit} from '../src/simulation/liquid/emitter.js';
import {inletState,commitRow} from '../src/simulation/liquid/gpu/batch.js';

const water=()=>({...particles(200,.004),lastSeq:0,cups:[],created:0,remainder:0,mode:'realtime',model:'pbf'});
const start=(s,seq,cup=0,ml=.5,id=seq)=>control(s,{seq,inlet:{pour:true,rate:50,nozzle:cup*.1,height:.3},dose:{id,cup,pl:ml*1e9}});
test('동일 컵은 이월하고 중복 요청과 다른 컵을 구분한다',()=>{
  const s=water();
  start(s,1);emit(s,.011);assert.equal(s.pour,false);
  assert.equal(s.created,7);assert.equal(s.remainder,.052);
  start(s,2,0,.5,1);assert.equal(s.pour,false);
  s.n=0;
  start(s,3);emit(s,.012);assert.equal(s.created,15);assert.equal(s.remainder,.04);
  start(s,4,1);assert.equal(s.remainder,0);
  emit(s,.005);control(s,{seq:5,inlet:{pour:false}});
  assert.equal(s.dose.left,250000000);assert.equal(s.dose.cancelled,true);
  assert.equal(s.requestedMl,1.25);
  assert.equal(s.carries[0],.04);
});
test('큰 정량을 두 정수로 전송하고 승인량만 차감한다',()=>{
  const s=water();start(s,1,0,300);
  const words=inletState(s,30000,[]);
  assert.equal(words[102]+words[103]*2**32,300e9);
  assert.equal(s.dose.left,300e9);
  s.inv={events:[],transfer:0,returned:0};
  const w=new Uint32Array(128);
  w[27]=w[21]=10000000;
  commitRow(s,{us:200,w,f:new Float32Array(w.buffer),counts:[0,0,0,0]});
  assert.equal(s.dose.left,300e9-10000000);
});
