// 벌집 컵의 정수 급수·이동 묶음과 보조 깔때기 교체 경계를 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {experiment,control} from '../src/simulation/liquid/engine.js';
import {advance,motionWindow} from '../src/simulation/liquid/motion.js';
import {timedPBF,stepMicros} from '../src/simulation/liquid/particles.js';

function fixture(){
  const cups=homes(['glass','honeycomb']);
  return experiment({cups,capacity:20000,d:.0025,model:'pbf',mode:'legacy',fill:1,specialBatch:true,
    ...inletFor(cups[0]),rate:100});
}
test('상주 벌집 컵에서만 기존 설정의 묶음을 승인하고 한 스텝 생성량은 8입자 이하다',()=>{
  const s=fixture();
  assert.equal(timedPBF(s),true);
  assert.equal(timedPBF({...s,specialBatch:false}),false);
  assert.equal(timedPBF({...s,model:'dfsph'}),false);
  s.pour=true;
  for(const rate of [5,25,50,100]){
    s.rate=rate;
    const us=stepMicros(s);
    assert.ok(rate*us*1000<=Math.round(s.unit*1e9)*8);
  }
});
test('자동 이송 묶음에서 보조 깔때기 탈착을 건너뛰지 않고 승인 전 자세를 보존한다',()=>{
  const s=fixture();
  control(s,{seq:1,action:'transfer',id:0,requireContent:true});
  assert.ok(s.action);
  const guide=s.action.guide;
  assert.ok(guide);
  assert.equal(motionWindow({...s,specialBatch:false},16000),null);
  assert.equal(motionWindow(s,16000),null);
  advance(s,.0005);s.time+=.0005;
  const before=structuredClone(s.cups),chunk=motionWindow(s,16000);
  assert.ok(chunk);
  assert.deepEqual(s.cups,before);
  assert.ok(chunk.frames.length>1);
  const retry=motionWindow(s,16000,Math.floor(chunk.us/2),1);
  assert.equal(retry.frames.length,1);
  assert.equal(retry.us,Math.floor(chunk.us/2));
  assert.ok(retry.next.time<chunk.next.time);
  assert.ok(chunk.frames.at(-1)[0].y>before[0].y);
  s.cups[0].y=guide.y+guide.height+s.cups[0].base+.002;
  assert.equal(motionWindow(s,16000),null);
  advance(s,.0005);s.time+=.0005;
  assert.deepEqual(s.action.guide,guide);
  const during=motionWindow(s,16000);
  assert.deepEqual(during.next.action.guide,guide);
});
