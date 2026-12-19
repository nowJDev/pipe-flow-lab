// flow-timing 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedTiming} from '../scripts/flow-timing.js';
test('예열 제외와 시간·동등성·메모리 채택 조건을 동시에 적용한다',()=>{
 const sample=Array.from({length:6},(_,i)=>({index:i,equal:true,
   base:{ms:i?100:1,bytes:150,steps:2128},candidate:{ms:i?90:500,bytes:100,steps:2128}}));
 const ok=pairedTiming(sample);
 assert.equal(ok.eligible,true);assert.equal(ok.faster,true);assert.equal(ok.base.median,100);
 for(const change of [{interrupted:true},{steps:32},{failed:true},{ms:0}]){
   const altered=structuredClone(sample);Object.assign(altered[3].candidate,change);
   assert.equal(pairedTiming(altered).eligible,false);
 }
 sample[2].equal=false;
 assert.equal(pairedTiming(sample).eligible,false);
});
