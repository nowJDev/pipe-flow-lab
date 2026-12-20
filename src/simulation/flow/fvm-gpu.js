// CPU의 운동량·SST 조립과 WebGPU의 면 유량·압력 풀이를 매 SIMPLE 반복에서 결합한다.
import {fvmSteps} from './fvm.js';

export async function solveFvmGpu(device,mesh,input,options){
  const reject=reason=>({numericalStatus:'incomparable',reason});
  if(!device)return reject('WebGPU 장치 없음');
  const {cells,faces}=mesh,n=cells.length,m=faces.length,groups=Math.ceil(n/64);
  const total=4*(m+n+groups);
  const {maxBufferSize,maxStorageBufferBindingSize,maxComputeWorkgroupsPerDimension}=device.limits;
  if(Math.max(total,16*m)>maxBufferSize||16*m>maxStorageBufferBindingSize||Math.ceil(m/64)>maxComputeWorkgroupsPerDimension)
    return reject('WebGPU 버퍼 또는 작업 그룹 한도 초과');
  const buffers=[],usage=GPUBufferUsage;
  function make(size,flags){
    const result=device.createBuffer({size,usage:flags});
    buffers.push(result);
    return result;
  }
  try{
    const code=(await import('./fvm.wgsl?raw')).default;
    const module=device.createShaderModule({code});
    const layout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({
      binding,visibility:GPUShaderStage.COMPUTE,buffer:{type:binding<3?'read-only-storage':'storage'}
    }))});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const pipelines=await Promise.all(['faces','gather','jacobi','residual'].map(entryPoint=>
      device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
    const offsets=new Uint32Array(n+1),links=[];
    for(const [i,a] of cells.entries()){
      for(const l of a.links)links.push(l.sign*(l.face+1),l.other??-1);
      offsets[i+1]=links.length/2;
    }
    const prediction=new Float32Array(4*m);
    const data=[prediction.byteLength,offsets.byteLength,4*links.length,4*m,8*n,4*n,4*n,4*groups]
      .map((size,i)=>make(size,usage.STORAGE|(i<3?usage.COPY_DST:usage.COPY_SRC)));
    const staging=make(total,usage.MAP_READ|usage.COPY_DST);
    device.queue.writeBuffer(data[1],0,offsets);
    device.queue.writeBuffer(data[2],0,new Int32Array(links));
    const binds=[false,true].map(swap=>device.createBindGroup({layout,entries:data.map((buffer,binding)=>({
      binding,resource:{buffer:swap&&[5,6].includes(binding)?data[11-binding]:buffer}
    }))}));
    const steps=fvmSteps(mesh,input,options);
    let row=steps.next();
    while(!row.done){
      const {faces:fields,sweeps}=row.value;
      for(let i=0;i<m;i++){
        const f=fields[i];
        prediction[4*i]=f.flux0;
        prediction[4*i+1]=f.coeff;
        prediction[4*i+2]=f.delta;
      }
      device.queue.writeBuffer(data[0],0,prediction);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      const dispatch=(stage,swap=0)=>{
        pass.setPipeline(pipelines[stage]);
        pass.setBindGroup(0,binds[swap]);
        pass.dispatchWorkgroups(stage===0?Math.ceil(m/64):groups);
      };
      dispatch(0);dispatch(1);
      for(let i=0;i<sweeps;i++)dispatch(2,i%2);
      dispatch(3);
      pass.end();
      encoder.copyBufferToBuffer(data[3],0,staging,0,4*m);
      encoder.copyBufferToBuffer(data[5+sweeps%2],0,staging,4*m,4*n);
      encoder.copyBufferToBuffer(data[7],0,staging,4*(m+n),4*groups);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const read=new Float32Array(staging.getMappedRange());
      for(let i=0;i<m;i++)fields[i].massFlux=read[i];
      const correction=read.slice(m,m+n);
      const continuity=Math.sqrt(read.subarray(m+n).reduce((s,x)=>s+x,0));
      staging.unmap();
      row=steps.next({correction,continuity});
    }
    return row.value;
  }finally{for(const buffer of buffers)buffer.destroy();}
}
