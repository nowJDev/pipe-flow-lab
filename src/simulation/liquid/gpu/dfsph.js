// CPU에서 형상과 이웃을 갱신하고 두 압력 보정 루프는 동일 GPU에서 실행한다.
import source from './dfsph.wgsl?raw';
import {adjacency} from '../adjacency.js';
import {save,finish} from '../particles.js';
import {density,pairs} from '../neighbors.js';
import {project} from '../boundaries.js';
import {viscosity} from '../dfsph.js';
import {contactVelocity} from '../pbf.js';
export async function createDFGPU(){
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter)return;
  const device=await adapter.requestDevice(),dispose=()=>device.destroy();
  let lost;
  device.lost.then(e=>lost=e.message||'장치 손실');
  device.onuncapturederror=e=>lost=e.error.message;
  try{
    const module=device.createShaderModule({code:source});
    const layout=device.createBindGroupLayout({entries:['read-only-storage','read-only-storage','storage','storage','storage','uniform']
      .map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
    const descriptor=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const pipelines=await Promise.all(['predict','reduce','correct'].map(entryPoint=>
      device.createComputePipelineAsync({layout:descriptor,compute:{module,entryPoint}})));
    async function correct(s,p,dt,volume){
      if(lost)throw Error(lost);
      const n=s.n,tol=volume?.001:.0001,limit=s.limit??50;
      const offsets=new Int32Array(n+1),links=new Int32Array(2*p.count);
      adjacency(n,p,offsets,links,new Int32Array(n));
      const rows=new Float32Array(n*12),v=new Float32Array(n*4),edges=new Float32Array(Math.max(4,links.length*4));
      for(let i=0;i<n;i++){
        rows.set([s.wallU[i],s.wallV[i],s.wallW[i],0,s.nx[i],s.ny[i],s.nz[i],s.solid[i],s.rho[i],s.diag[i],offsets[i],offsets[i+1]],12*i);
        v.set([s.u[i],s.v[i],s.w[i],0],4*i);
      }
      for(let i=0;i<links.length;i++){
        const k=Math.abs(links[i])-1,g=Math.sign(links[i]),a=4*i;
        edges[a]=g*p.gx[k];edges[a+1]=g*p.gy[k];edges[a+2]=g*p.gz[k];edges[a+3]=g>0?p.b[k]:p.a[k];
      }
      const args=new Float32Array([0,0,dt/s.d,tol]);
      new Uint32Array(args.buffer).set([n,limit]);
      const B=GPUBufferUsage,buffers=[];
      function alloc(size,usage){
        if(size>device.limits.maxStorageBufferBindingSize)throw Error('DFSPH 버퍼 한도');
        const b=device.createBuffer({size,usage});buffers.push(b);return b;
      }
      try{
        const entries=[rows,edges,v,8*n,20,args].map((data,binding)=>{
          const buffer=alloc(data.byteLength||data,B.COPY_DST|B.COPY_SRC|(binding===5?B.UNIFORM:B.STORAGE));
          if(data.byteLength)device.queue.writeBuffer(buffer,0,data);
          return {binding,resource:{buffer}};
        });
        const group=device.createBindGroup({layout,entries});
        const out=alloc(v.byteLength+20,B.MAP_READ|B.COPY_DST);
        const enc=device.createCommandEncoder(),pass=enc.beginComputePass();
        pass.setBindGroup(0,group);
        for(let i=0;i<=limit;i++)for(let j=0;j<3;j++){
          pass.setPipeline(pipelines[j]);pass.dispatchWorkgroups(j===1?1:Math.ceil(n/128));
        }
        pass.end();
        enc.copyBufferToBuffer(buffers[2],0,out,20,v.byteLength);
        enc.copyBufferToBuffer(buffers[4],0,out,0,20);
        device.queue.submit([enc.finish()]);
        await out.mapAsync(GPUMapMode.READ);
        const data=new Float32Array(out.getMappedRange()),[count,mean,max,size,done]=data;
        if(lost||!done||!data.every(Number.isFinite))throw Error(lost||'보정 결과 오류');
        for(let i=0;i<n;i++){s.u[i]=data[i*4+5];s.v[i]=data[i*4+6];s.w[i]=data[i*4+7];}
        return {count,mean:size?mean:null,max,excluded:n-size,ok:size?mean<=tol:null};
      }finally{buffers.forEach(b=>b.destroy());}
    }
    async function step(s,dt){
      save(s);project(s);
      let list=pairs(s);density(s,list);
      viscosity(s,list,dt,s.material.mu/s.material.density);
      for(let i=0;i<s.n;i++)s.v[i]-=s.g*dt;
      const volume=await correct(s,list,dt,true);
      for(let i=0;i<s.n;i++){s.x[i]+=s.u[i]*dt;s.y[i]+=s.v[i]*dt;s.z[i]+=s.w[i]*dt;}
      project(s,true);contactVelocity(s);
      list=pairs(s);density(s,list);
      const divergence=await correct(s,list,dt,false);
      s.df={volume,divergence,failed:volume.ok===false||divergence.ok===false};
      finish(s,dt);
    }
    return {step,dispose};
  }catch(e){dispose();throw e;}
}
