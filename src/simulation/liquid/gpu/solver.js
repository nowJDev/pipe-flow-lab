// 입자 이웃·압축·평활화는 GPU에서, 복잡한 용기 경계와 승인 상태는 Worker에서 관리한다.
import source from './pbf.wgsl?raw';
import {save} from '../particles.js';
import {quality} from '../backend.js';
import {project} from '../boundaries.js';
import {contactVelocity} from '../pbf.js';
import {acceptGPU} from '../checkpoint.js';

export async function createGPU(mm){
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter||!quality(mm,adapter.limits))return;
  const device=await adapter.requestDevice();
  let lost;
  device.lost.then(e=>{lost=e.message||'장치 손실';});
  device.onuncapturederror=e=>{lost=e.error.message;};
  try{
    device.pushErrorScope('validation');
    const layout=device.createBindGroupLayout({entries:['read-only-storage','storage','read-only-storage',
      'storage','storage','storage','uniform'].map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
    const descriptor=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const module=device.createShaderModule({code:source});
    const messages=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if(messages.length)throw Error(messages.map(m=>m.lineNum+' '+m.message).join(' / '));
    const pipelines={};
    for(const entryPoint of ['insert','density','correct','velocity','diffuse']){
      pipelines[entryPoint]=await device.createComputePipelineAsync({layout:descriptor,compute:{module,entryPoint}});
    }
    const U=GPUBufferUsage;
    const buffer=(size,usage=U.STORAGE|U.COPY_DST|U.COPY_SRC)=>device.createBuffer({size,usage});
    const cap=Math.max(2000,quality(mm).capacity),size=32*cap;
    const a=buffer(size),b=buffer(size),wall=buffer(size),heads=buffer(cap*16),
      shared=[wall,heads,buffer(cap*4),buffer(cap*8),buffer(16,U.UNIFORM|U.COPY_DST)];
    const output=buffer(size,U.COPY_DST|U.MAP_READ);
    const sets=[[a,b],[b,a]].map(pair=>device.createBindGroup({layout,
      entries:[...pair,...shared].map((buffer,binding)=>({binding,resource:{buffer}}))}));
    const error=await device.popErrorScope();
    if(error)throw Error(error.message);
    const input=new Float32Array(cap*8),geometry=new Float32Array(cap*8);
    let tmp;
    async function step(s,dt){
      if(lost)throw Error(lost);
      if(!tmp||tmp.capacity!==s.capacity)tmp={capacity:s.capacity,x:new Float32Array(cap),y:new Float32Array(cap),z:new Float32Array(cap)};
      const prev=s.step,n=s.n;
      const predicted={...s,...tmp,separated:null};
      for(let i=0;i<n;i++){
        tmp.x[i]=s.x[i]+dt*s.u[i];tmp.y[i]=s.y[i]+dt*(s.v[i]-dt*s.g);tmp.z[i]=s.z[i]+dt*s.w[i];
      }
      save(s);project(predicted,true);
      for(let i=0;i<n;i++){
        const k=i*8;
        geometry[k]=s.nx[i];geometry[k+1]=s.ny[i];geometry[k+2]=s.nz[i];geometry[k+3]=s.solid[i];
        geometry[k+4]=input[k]=tmp.x[i];geometry[k+5]=input[k+1]=tmp.y[i];geometry[k+6]=input[k+2]=tmp.z[i];
        geometry[k+7]=predicted.side[i];
        input[k+4]=s.x[i];input[k+5]=s.y[i];input[k+6]=s.z[i];
      }
      const q=device.queue,enc=device.createCommandEncoder();
      q.writeBuffer(a,0,input,0,n*8);q.writeBuffer(wall,0,geometry,0,n*8);
      q.writeBuffer(shared[4],0,new Float32Array([n,s.d,dt,s.smooth??.075]));
      let read=0;
      function run(...names){
        const pass=enc.beginComputePass();
        for(const key of names){
          pass.setPipeline(pipelines[key]);pass.setBindGroup(0,sets[read]);
          pass.dispatchWorkgroups(Math.ceil(n/64));
          if(key!=='insert'&&key!=='density')read^=1;
        }
        pass.end();
      }
      for(let k=0;k<=s.iterations;k++){
        enc.clearBuffer(heads);
        run('insert','density',k===s.iterations?'velocity':'correct');
      }
      run('diffuse');
      enc.copyBufferToBuffer(read?b:a,0,output,0,n*32);
      q.submit([enc.finish()]);
      await output.mapAsync(GPUMapMode.READ,0,n*32);
      try{
        if(lost)throw Error(lost);
        acceptGPU(s,new Float32Array(output.getMappedRange(0,n*32)),dt,prev);
      }finally{output.unmap();}
      project(s,true);contactVelocity(s);
    }
    return {step,dispose:()=>device.destroy()};
  }catch(e){device.destroy();throw e;}
}
