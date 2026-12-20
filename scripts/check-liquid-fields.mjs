// Chrome WebGPU에서 실제 벽 텍스처를 보간해 벌집 여섯 창과 위아래 격벽을 검사한다.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'vite';

const server=await createServer({server:{host:'127.0.0.1',port:0,open:false,hmr:false}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  await page.route('**/field-probe',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto(server.resolvedUrls.local[0]+'field-probe');
  for(const meshStepMm of [null,1,.5]){
    const report=await page.evaluate(async meshStepMm=>{
      const {vessel}=await import('/src/simulation/liquid/vessels.js');
      const {wallDistance}=await import('/src/simulation/liquid/boundaries.js');
      const {fieldCache}=await import('/src/simulation/liquid/gpu/field-cache.js');
      const {field}=await import('/src/simulation/liquid/gpu/integrate.js');
      const device=await (await navigator.gpu.requestAdapter()).requestDevice();
      device.pushErrorScope('validation');
      try{
        const cup={...vessel('honeycomb'),meshStepMm},cache=fieldCache();
        const t0=performance.now(),map=field(device,cup,.0025,cache);
        const t1=performance.now(),hit=field(device,{...cup,a:.3},.0025,cache);
        const t2=performance.now();
        hit.texture.destroy();
        const probes=[];
        for(let i=0;i<6;i++){
          const u=Math.cos(i*Math.PI/3),v=Math.sin(i*Math.PI/3);
          for(let k=0;k<=600;k++)probes.push([k*u/20000,.016,k*v/20000]);
          for(const y of [.005,.032])probes.push([.015*u,y,.015*v]);
        }
        const uv=new Float32Array(probes.flatMap(q=>[...q.map((x,k)=>((x-map.low[k])/map.step+.5)/map.size[k]),0]));
        const usage=GPUBufferUsage,bytes=probes.length*4;
        const input=device.createBuffer({size:uv.byteLength,usage:usage.STORAGE|usage.COPY_DST});
        const output=device.createBuffer({size:bytes,usage:usage.STORAGE|usage.COPY_SRC});
        const read=device.createBuffer({size:bytes,usage:usage.COPY_DST|usage.MAP_READ});
        device.queue.writeBuffer(input,0,uv);
        const module=device.createShaderModule({code:`
          @group(0) @binding(0) var grid:texture_3d<f32>;
          @group(0) @binding(1) var bilinear:sampler;
          @group(0) @binding(2) var<storage,read> uv:array<vec4f>;
          @group(0) @binding(3) var<storage,read_write> result:array<f32>;
          @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
            if(id.x<arrayLength(&uv)){result[id.x]=textureSampleLevel(grid,bilinear,uv[id.x].xyz,0.).x;}
          }`});
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
        const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:
          [map.view,sampler,{buffer:input},{buffer:output}].map((resource,binding)=>({binding,resource}))});
        const command=device.createCommandEncoder(),pass=command.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(probes.length/64));pass.end();
        command.copyBufferToBuffer(output,0,read,0,bytes);
        device.queue.submit([command.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const actual=new Float32Array(read.getMappedRange());
        let maxErrorMm=0,worstMm,minimumOpenMm=Infinity,failed=0;
        probes.forEach((p,i)=>{
          const cpu=wallDistance(cup,...p),gpu=actual[i];
          const error=Math.abs(cpu-gpu)*1000;
          if(error>maxErrorMm){maxErrorMm=error;worstMm=p.map(v=>v*1000);}
          const open=p[1]===.016;
          if(open)minimumOpenMm=Math.min(minimumOpenMm,gpu*1000);
          if(open?!(cpu>.00125&&gpu>.00125):!(cpu<0&&gpu<0))failed++;
        });
        read.unmap();
        const error=await device.popErrorScope();
        if(error)throw Error(error.message);
        return {meshStepMm,count:probes.length,failed,maxErrorMm,worstMm,minimumOpenMm,bytes:cache.bytes,
          hit:hit.hit,buildMs:t1-t0,reuseMs:t2-t1};
      }finally{device.destroy();}
    },meshStepMm);
    console.log(JSON.stringify(report));
    assert.equal(report.failed,0);
    assert.equal(report.hit,true);
  }
}finally{
  await browser?.close();
  await server.close();
}
