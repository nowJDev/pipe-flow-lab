// 압축한 방향 주소와 GPU 버퍼·수동 품질의 상한을 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateBuffers, allows, choose, settings } from '../src/simulation/flow/policy.js';
import { domain } from '../src/simulation/flow/domain.js';
import { planLinks, directions } from '../src/simulation/flow/lbm.js';

test('128 MiB 바인딩에 균일 24셀은 가능하고 32셀은 거절한다',()=>{
  const limits={maxBufferSize:256*2**20,maxStorageBufferBindingSize:128*2**20,
    maxStorageBuffersPerShaderStage:5,maxComputeInvocationsPerWorkgroup:128,
    maxComputeWorkgroupSizeX:128,maxComputeWorkgroupsPerDimension:65535};
  assert.ok(allows(limits,24));
  assert.ok(!allows(limits,32));
  const n=96*24**3, mem=estimateBuffers({size:n,linkBytes:n*8,paramsBytes:5400*256});
  assert.equal(mem.sizes.input,100859904);
  assert.equal(mem.inspect,20);
  assert.ok(mem.total<260*n);
  assert.ok(!allows(limits,24,{size:n,linkBytes:129*2**20,paramsBytes:5400*256}));
  assert.deepEqual(settings('veryHigh'),{D:24,period:96,ramp:1920,maxSteps:5400});
  assert.equal(choose('webgpu','auto',{basic:1,high:2,veryHigh:3}),'high');
});
test('내부 셀과 모든 경계의 압축 주소가 전체 주소와 일치한다',()=>{
  const g=domain('plane',45,8);
  const dense=planLinks(g,true).links, packed=planLinks(g,true,true).links;
  assert.ok(packed.length<dense.length/2);
  for(let k=0;k<g.size;k++) {
    const offset=packed[k];
    if(offset===0xffffffff){assert.equal(dense[k],offset);continue;}
    directions.forEach(([x,y,z],i)=>{
      const addr=offset?packed[offset+i]:i*g.size+k-x-g.nx*(y+g.ny*z);
      assert.equal(addr,dense[i*g.size+k]);
    });
  }
});
