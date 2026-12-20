// 실제 WebGPU의 출생 순서와 급수 이월량을 단일 묶음에서 검사한다.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {disk} from '../src/simulation/liquid/emitter.js';
import {inletState,checkInlet} from '../src/simulation/liquid/gpu/batch.js';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage();
  await page.route('http://localhost/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto('http://localhost/');
  const code=['const inactiveBit:u32=2147483648u;',...['contacts','step','local-rows'].map(part=>
    readFileSync(new URL('../src/simulation/liquid/gpu/'+part+'.wgsl',import.meta.url),'utf8'))].join('\n');
  const d=.0025,unit=.015625,spots=disk(d);
  const cases=[{n:256},{n:257},{n:6400},{n:0,rem:unit*2},{n:0,pour:false},{n:0,capacity:3},{n:1,blocked:true}];
  const inputs=cases.map(({n,rem=0,pour=true,blocked=false})=>Array.from(
    inletState({n,rate:100,pour,unit,remainder:rem},5000,blocked?[[0,0]]:spots)));
  const {rows,compare}=await page.evaluate(async({code,cases,inputs,d})=>{
    const adapter=await navigator.gpu.requestAdapter();
    const device=await adapter.requestDevice();
    device.pushErrorScope('validation');
    const module=device.createShaderModule({code});
    const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if(errors.length)throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'selectDt'}});
    const U=GPUBufferUsage,make=(size,usage)=>device.createBuffer({size,usage});
    const texture=device.createTexture({dimension:'3d',size:[1,1,1],format:'rg16float',usage:GPUTextureUsage.TEXTURE_BINDING});
    const config=make(288,U.UNIFORM|U.COPY_DST),cfg=new Float32Array(72);
    cfg.set([0,d,0,0,0,.2,9.81,1]);
    for(const index of [8,40]){
      cfg[index+7]=1;
      cfg.set([1,1,1,.001,1,1,1],index+8);
    }
    device.queue.writeBuffer(config,0,cfg);
    const rows=[];
    for(const [k,{n,capacity=n+8}] of cases.entries()){
      const points=make(capacity*64,U.STORAGE|U.COPY_DST),stats=make(4096,U.STORAGE|U.COPY_SRC|U.COPY_DST);
      const result=make(512,U.MAP_READ|U.COPY_DST);
      const src=new Float32Array(capacity*16);
      // 큰 배치의 끝에만 장애물을 놓아 첫 스텝 탐색이 마지막 인덱스까지 닿는지 검사한다.
      for(let i=n===6400?n-1:0;i<n;i++)src[i*16+1]=.194;
      device.queue.writeBuffer(points,0,src);
      device.queue.writeBuffer(stats,0,new Uint32Array(inputs[k]));
      const bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:1,resource:{buffer:points}},{binding:5,resource:{buffer:stats}},{binding:6,resource:{buffer:config}},
        {binding:7,resource:texture.createView()},{binding:8,resource:texture.createView()},
        {binding:9,resource:device.createSampler()},
      ]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,bind);pass.dispatchWorkgroups(1);pass.end();
      encoder.copyBufferToBuffer(stats,0,result,0,512);device.queue.submit([encoder.finish()]);
      await result.mapAsync(GPUMapMode.READ);
      rows.push(Array.from(new Uint32Array(result.getMappedRange())));
      result.unmap();result.destroy();points.destroy();stats.destroy();
    }
    // 고정 격자에 같은 입자를 배치해 직렬과 8레인 분할 양쪽의 실제 위치·밀도와 최대 잔차를 읽는다.
    const layout=device.createBindGroupLayout({entries:[
      ...['read-only-storage','storage','storage','storage','storage','storage','uniform'].map(type=>({buffer:{type}})),
      {texture:{viewDimension:'3d'}},{texture:{viewDimension:'3d'}},{sampler:{}},{buffer:{type:'read-only-storage'}},
    ].map((v,binding)=>({...v,binding,visibility:GPUShaderStage.COMPUTE}))});
    const pl=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const kernels={};
    for(const entryPoint of ['countCells','candidates','density','correct','parallelRows','parallelDensity','parallelCorrect',
      'warmDensity','warmCorrect','parallelWarmDensity','anchorCells','compactRows','localRows'])
      kernels[entryPoint]=await device.createComputePipelineAsync({layout:pl,compute:{module,entryPoint}});
    const compare=[];
    for(const n of [1280,2048,2049,6400,19200,98]){
      const xyz=new Float32Array(n*16),busy=n===98;
      if(!busy)for(let i=0;i<n;i++){
        xyz[16*i]=(i%16)*d*.97;
        xyz[16*i+1]=.05+Math.floor(i/256)*d*.97;
        xyz[16*i+2]=(Math.floor(i/16)%16)*d*.97;
      }
      const results=[];
      // 필수 보정에서는 최대값 축약만 생략하므로 동일한 물리 출력이 나와야 한다.
      for(const [parallel,warm,local] of [[false,false],[true,false],[false,false,true],[false,true],[true,true]]){
        const buf=size=>make(size,U.STORAGE|U.COPY_SRC|U.COPY_DST);
        const buffers=[buf(64*n),buf(64*n),buf((2*n+1)*4),buf(102*n*4),buf(8*n),buf(4160),config];
        const controls=new Uint32Array(128);
        controls[16]=n;controls[18]=500;controls[38]=1;controls[76]=1;
        if(local){
          // 첫 입자를 먼 곳에서 중앙으로 가져오고 나머지 행이 유지되는지 전역 해와 대조한다.
          const before=xyz.slice();
          before[0]=-.1;
          controls[30]=1;
          device.queue.writeBuffer(buffers[0],0,before);
          device.queue.writeBuffer(buffers[5],0,controls);
        }
        const ports=buf(32);
        const bind=device.createBindGroup({layout,entries:[
          ...buffers.map(buffer=>({buffer})),texture.createView(),texture.createView(),device.createSampler(),{buffer:ports},
        ].map((resource,binding)=>({resource,binding}))});
        if(local){
          const pre=device.createCommandEncoder(),pass=pre.beginComputePass();
          pass.setBindGroup(0,bind);
          for(const key of ['anchorCells','compactRows','localRows']){
            pass.setPipeline(kernels[key]);pass.dispatchWorkgroups(Math.ceil(n/64));
          }
          pass.end();pre.clearBuffer(buffers[2]);pre.clearBuffer(buffers[5]);
          device.queue.submit([pre.finish()]);
          controls[30]=2;controls[84]=n;
        }
        device.queue.writeBuffer(buffers[5],0,controls);
        device.queue.writeBuffer(buffers[0],0,xyz);
        const output=make(512+n*64,U.MAP_READ|U.COPY_DST);
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
        pass.setBindGroup(0,bind);
        function dispatch(stage,size){
          pass.setPipeline(kernels[stage]);pass.dispatchWorkgroups(Math.ceil(n/size));
        }
        if(local){
          for(const key of ['anchorCells','compactRows','localRows'])dispatch(key,64);
        }else{
          dispatch('countCells',64);
          dispatch(parallel?'parallelRows':'candidates',parallel?4:64);
        }
        if(!busy){
          dispatch(warm?(parallel?'parallelWarmDensity':'warmDensity'):(parallel?'parallelDensity':'density'),parallel?16:64);
          dispatch(parallel?'parallelCorrect':warm?'warmCorrect':'correct',parallel?16:64);
        }
        pass.end();
        encoder.copyBufferToBuffer(buffers[5],0,output,0,512);
        encoder.copyBufferToBuffer(buffers[1],0,output,512,n*64);
        device.queue.submit([encoder.finish()]);
        await output.mapAsync(GPUMapMode.READ);
        const raw=output.getMappedRange().slice(0);
        results.push({flag:new Uint32Array(raw)[10],values:new Float32Array(raw)});
        output.unmap();output.destroy();ports.destroy();
        buffers.slice(0,6).forEach(buffer=>buffer.destroy());
      }
      const [a,b,local,...warm]=results;
      const updates=new Uint32Array(local.values.buffer)[100];
      if(local.flag!==a.flag||!updates||!busy&&updates>=n)throw Error('국소 목록 갱신 오류 '+n+' · '+updates);
      let position=0,density=0;
      for(let k=128;k<a.values.length;k+=16){
        for(const row of [b,local,...warm]){
          for(let j=k;j<k+3;j++)position=Math.max(position,Math.abs(a.values[j]-row.values[j]));
          density=Math.max(density,Math.abs(a.values[k+3]-row.values[k+3]));
        }
      }
      if(warm.some(r=>r.flag!==a.flag||r.values[36]!==0)||warm[0].values[35]!==0||
          Math.abs(warm[1].values[35]-b.values[35])>1e-5)
        throw Error('필수 보정의 오류 플래그 또는 축약 결과 불일치');
      compare.push({n,updates,position,density,flags:[a.flag,b.flag],peak:a.values[36],shift:a.values[35],
        diff:Math.max(...[35,36].map(k=>Math.abs(a.values[k]-b.values[k])))});
    }
    const error=await device.popErrorScope();
    device.destroy();
    if(error)throw Error(error.message);
    return {rows,compare};
  },{code,cases,inputs,d});
  for(const [k,w] of rows.entries()){
    const {n,pour=true,blocked,capacity}=cases[k];
    assert.equal(w[10],0,'출생 오류 '+k);
    assert.equal(w[26],!pour||blocked?0:capacity??8);
    assert.equal(w[25],blocked?1:capacity?2:0);
    assert.equal(w[22],w[26]+Number(n>0));
    checkInlet(inputs[k][21],w[27],w[26],w[28],w[21],inputs[k][20]);
    const values=new Float32Array(new Uint32Array(w).buffer);
    for(let i=0;i<w[26];i++){
      const [x,z]=spots[i+Number(n>0)];
      assert.equal(values[40+4*i],Math.fround(x));
      assert.equal(values[42+4*i],Math.fround(z));
    }
  }
  console.log('WebGPU 급수 검사 통과',rows.length);
  console.table(compare);
  for(const row of compare){
    if(row.n===98){assert.deepEqual(row.flags,[6,6]);continue;}
    assert.deepEqual(row.flags,[0,0]);
    assert.ok(row.peak>0&&row.shift>0);
    assert.ok(row.position<1e-6&&row.density<1e-5&&row.diff<1e-5);
  }
}finally{await browser.close();}
