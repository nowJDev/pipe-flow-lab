// D3Q19 검증 경로의 sum 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateBuffers} from '../src/simulation/flow/policy.js';
import {loadShader} from '../src/simulation/flow/load-gpu.js';

test('시간축 보상항은 GPU에만 두고 그룹당 32바이트씩 전송',()=>{
  for(const loadLinks of [0,127,128,129]){
    const layout={size:100,linkBytes:64,paramsBytes:32,loadLinks};
    const plain=estimateBuffers(layout), kahan=estimateBuffers({...layout,accumulation:'kahan'});
    assert.equal(kahan.inspect,plain.inspect);
    assert.equal(kahan.total-plain.total,32*Math.ceil(loadLinks/128));
  }
  assert.match(loadShader('kahan'),/correction/);
  assert.doesNotMatch(loadShader('plain'),/correction/);
});
test('하중 재생은 방향 반대 쌍과 남은 링크를 여섯 성분에 한 번씩 더한다',async()=>{
  const {replay}=await import('../scripts/replay-loads.js');
  const samples=new Float32Array(129*6*4);
  for(let j=0;j<6;j++){
    samples[j]=1e8;
    samples[6+j]=-1e8;
    samples[128*6+j]=j+1;
    samples[129*6+j]=-(j+1);
    samples[2*129*6+j]=j+2;
    samples[3*129*6+j]=j+3;
  }
  const r=replay(samples,129);
  assert.deepEqual(r.reference,[5,7,9,11,13,15]);
  assert.deepEqual(r.paired,r.reference);
  assert.throws(()=>replay(samples.subarray(6),129));
});
