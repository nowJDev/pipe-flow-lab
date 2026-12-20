// 장치 한도에 맞춰 낙하 후보를 나누고 취소된 묶음의 응답을 폐기한다.
import code from './transfer.wgsl?raw';
import {world} from '../vessels.js';
import {openings} from '../ports.js';

export async function scoreFlights(device,target,origins,velocity,g,signal,batch=Infinity){
  const faces=openings(target).map(port=>({
    id:port.id,center:world(target,...port.center.map(x=>x*.001)),
    normal:world(target,...port.normal).map((v,k)=>v-[target.x,target.y,target.z][k]),
  }));
  const max=Math.floor(Math.min(device.limits.maxStorageBufferBindingSize,device.limits.maxBufferSize)/64);
  const size=Math.min(batch,max,64*device.limits.maxComputeWorkgroupsPerDimension);
  if(!(size>0&&Number.isInteger(size)))throw RangeError('낙하 후보 묶음 한도 오류');
  const module=device.createShaderModule({code});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'assess'}});
  const hits=origins.map(()=>null),U=GPUBufferUsage,total=origins.length*faces.length;
  for(let start=0;start<total;start+=size){
    signal?.throwIfAborted();
    const count=Math.min(size,total-start),data=new Float32Array(count*16);
    for(let i=0;i<count;i++){
      const j=start+i,face=faces[j%faces.length];
      data.set([...origins[Math.floor(j/faces.length)],g,...velocity,0,...face.center,0,...face.normal,0],16*i);
    }
    const owned=[];
    function make(size,usage){
      const buffer=device.createBuffer({size,usage});
      owned.push(buffer);
      return buffer;
    }
    try{
      const input=make(count*64,U.STORAGE|U.COPY_DST),output=make(count*16,U.STORAGE|U.COPY_SRC);
      const read=make(count*16,U.MAP_READ|U.COPY_DST);
      device.queue.writeBuffer(input,0,data);
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:[input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
      encoder.copyBufferToBuffer(output,0,read,0,count*16);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      signal?.throwIfAborted();
      const values=new Float32Array(read.getMappedRange());
      for(let i=0;i<count;i++){
        const j=start+i,k=Math.floor(j/faces.length),time=values[i*4+2];
        if(time>0&&(!hits[k]||time<hits[k].time)){
          hits[k]={port:faces[j%faces.length].id,time,x:values[i*4],z:values[i*4+1],cost:values[i*4+3]};
        }
      }
      read.unmap();
    }finally{for(const buffer of owned)buffer.destroy();}
  }
  return hits;
}
