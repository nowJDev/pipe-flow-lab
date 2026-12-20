// 정밀 GPU의 셀 충돌과 이동·생성 후 후보 행을 브라우저에서 CPU 전수 조사와 비교한다.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {preview} from 'vite';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server;
try{
  server=await preview({preview:{port:4186,host:'127.0.0.1',open:false}});
  const page=await browser.newPage();
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'domcontentloaded'});
  const src=['contacts','step'].map(f=>readFileSync('src/simulation/liquid/gpu/'+f+'.wgsl','utf8')).join('\n');
  const report=await page.evaluate(async code=>{
    const device=await (await navigator.gpu.requestAdapter()).requestDevice();
    try{
      const module=device.createShaderModule({code:'const inactiveBit:u32=2147483648u;\n'+code});
      const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
      if(errors.length)throw Error(errors.map(m=>m.message).join(' / '));
      const U=GPUBufferUsage;
      const cap=5000,q=device.queue,bytes=cap*102*4;
      const buffer=(size,usage=U.STORAGE|U.COPY_SRC|U.COPY_DST)=>device.createBuffer({size,usage});
      const fields={0:buffer(cap*64),2:buffer((2*cap+1)*4),3:buffer(bytes),5:buffer(1024),6:buffer(288,U.UNIFORM|U.COPY_DST)};
      const out=buffer(bytes+1024,U.MAP_READ|U.COPY_DST);
      const stages=await Promise.all(['countCells','parallelRows'].map(async (entryPoint,i)=>{
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
        const entries=Object.entries(fields).map(([id,buffer])=>({binding:Number(id),resource:{buffer}}));
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
        return {pipeline,group,span:i?4:64};
      }));
      const positions=new Float32Array(16*cap),stats=new Uint32Array(256),d=.004;
      const cfg=new Float32Array(72);cfg[1]=d;cfg[7]=1;
      q.writeBuffer(fields[6],0,cfg);
      let total=0,last=0;
      for(let tick=0;tick<12;tick++){
        const n=510+tick;
        for(let i=0;i<n;i++){
          const p=[(i%8-4)*d,((i>>3)%8-4)*d,((i>>6)-4)*d];
          if(i%7===0)p[0]+=.00026*tick;
          if(i%9===0)p[1]-=.00097*tick;
          if(i%11===0)p[2]+=8*d*2.401;
          positions.set(p,16*i);
        }
        stats[16]=n;stats[18]=500;stats[30]=tick+1;stats[38]=1;stats[76]=1;stats[84]=last;
        q.writeBuffer(fields[0],0,positions);q.writeBuffer(fields[5],0,stats);
        const enc=device.createCommandEncoder();enc.clearBuffer(fields[2]);
        const pass=enc.beginComputePass();
        for(const {pipeline,group,span} of stages){pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(n/span));}
        pass.end();enc.copyBufferToBuffer(fields[3],0,out,0,bytes);enc.copyBufferToBuffer(fields[5],0,out,bytes,1024);
        q.submit([enc.finish()]);await out.mapAsync(GPUMapMode.READ);
        const buf=out.getMappedRange(),words=new Uint32Array(buf),floats=new Float32Array(buf);
        if(words[bytes/4+10])throw Error('row flag '+words[bytes/4+10]);
        const coords=Array.from({length:n},(_,i)=>Array.from(floats.subarray(cap*2+4*i,cap*2+4*i+3)));
        for(let i=0;i<n;i++){
          const ids=Array.from({length:words[cap+i]},(_,k)=>words[6*cap+k*cap+i]);
          if(new Set(ids).size!==ids.length)throw Error('duplicate');
          if(!coords[i].every((v,a)=>Math.abs(v-positions[16*i+a])<=1e-8))throw Error('stale');
          for(let j=0;j<n;j++){
            const r=Math.hypot(coords[i][0]-coords[j][0],coords[i][1]-coords[j][1],coords[i][2]-coords[j][2]);
            if(Math.abs(r-2.4001*d)>1e-8&&ids.includes(j)!==(i!==j&&r<2.4001*d))throw Error([tick,i,j,r,ids.length].join(','));
          }
          total+=ids.length;
        }
        out.unmap();last=n;
      }
      return {total,last};
    }finally{device.destroy();}
  },src);
  console.log("Chrome",browser.version(),"비교한 방향성 후보 수",report.total,"최종 입자 수",report.last);
}finally{await browser.close();await server?.close();}
