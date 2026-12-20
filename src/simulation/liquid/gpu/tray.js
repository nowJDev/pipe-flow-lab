// 한 스텝의 GPU 받침대 후보를 읽어 CPU 대조용으로 검증한 뒤 반환한다.
import code from './tray.wgsl?raw';
import {sampleTray,waveRate} from '../tray.js';

export async function createTrayStep(device){
  const module=device.createShaderModule({code});
  const stages=await Promise.all(['transport','restrictFlow','update'].map(entryPoint=>
    device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})));
  return async function step(grid,dt){
    const {nx,nz,dx,cells}=grid,n=nx*nz;
    const before=sampleTray(grid);
    if(!(Number.isFinite(dt)&&dt>0&&dt*waveRate(grid)<=.4))throw RangeError('받침대 CFL 한도 초과');
    const faces=2*(nx+1)*(nz+1)*16;
    const limits=device.limits;
    if(faces>Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)||
       Math.ceil(Math.max(nx+1,nz+1)/8)>limits.maxComputeWorkgroupsPerDimension)
      throw RangeError('받침대 장치 예산 초과');
    const U=GPUBufferUsage,buffers=[];
    const alloc=(size,usage)=>{
      const b=device.createBuffer({size,usage});
      buffers.push(b);
      return b;
    };
    device.pushErrorScope('validation');
    let pending=true;
    try{
      const args=alloc(16,U.UNIFORM|U.COPY_DST),input=alloc(n*16,U.STORAGE|U.COPY_DST);
      const flow=alloc(faces,U.STORAGE),factor=alloc(n*4,U.STORAGE);
      const output=alloc(n*16,U.STORAGE|U.COPY_SRC),read=alloc(n*16,U.MAP_READ|U.COPY_DST);
      const params=new Uint32Array([nx,nz,0,0]);
      new Float32Array(params.buffer).set([dt/dx,9.81],2);
      const packed=new Float32Array(n*4);
      for(let i=0;i<n;i++)packed.set(cells.subarray(3*i,3*i+3),4*i);
      device.queue.writeBuffer(args,0,params);
      device.queue.writeBuffer(input,0,packed);
      const work=device.createCommandEncoder();
      const resources=[args,input,flow,factor,output];
      stages.forEach((pipeline,index)=>{
        const bindings=[[0,1,2],[0,1,2,3],[0,1,2,3,4]][index];
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
          entries:bindings.map(binding=>({binding,resource:{buffer:resources[binding]}}))});
        const pass=work.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(Math.ceil((nx+1)/8),Math.ceil((nz+1)/8));pass.end();
      });
      work.copyBufferToBuffer(output,0,read,0,n*16);
      device.queue.submit([work.finish()]);
      pending=false;
      const error=await device.popErrorScope();
      if(error)throw Error(error.message);
      await read.mapAsync(GPUMapMode.READ);
      const data=new Float32Array(read.getMappedRange());
      const next={...grid,cells:cells.slice(),revision:grid.revision+1,time:grid.time+dt,absorbed:[],emitted:[]};
      for(let i=0;i<n;i++)next.cells.set(data.subarray(i*4,i*4+3),i*3);
      read.unmap();
      if(Math.abs(sampleTray(next).ml-before.ml)>Math.max(1e-9,before.ml*1e-6))throw Error('받침대 물수지 오류');
      return next;
    }finally{
      buffers.forEach(b=>b.destroy());
      if(pending)await device.popErrorScope();
    }
  };
}
