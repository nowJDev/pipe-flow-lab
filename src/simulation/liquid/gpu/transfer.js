// 장치 한도에 맞춰 낙하 후보를 나누고 취소된 묶음의 응답을 폐기한다.
import code from './transfer.wgsl?raw';
import {preferHit,portHit} from '../motion.js';
import {world} from '../vessels.js';
import {openings} from '../ports.js';

export async function scoreFlights(device,target,origins,velocity,g,signal,batch=Infinity,r=0){
  const faces=openings(target).map(port=>({
    port,center:world(target,...port.center.map(x=>x*.001)),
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
        if(time>0){
          const p=origins[k].map((x,l)=>x+velocity[l]*time-(l===1?.5*g*time*time:0));
          const hit=portHit(target,faces[j%faces.length].port,p,r,time);
          if(preferHit(hits[k],hit))hits[k]={port:hit.port,inside:hit.inside,time,x:values[i*4],z:values[i*4+1],cost:values[i*4+3]};
        }
      }
      read.unmap();
    }finally{for(const buffer of owned)buffer.destroy();}
  }
  return hits;
}
// 후보 간에는 두 거리장만 공유한다. 실제 채택은 동일 초기량의 독립 CPU 재적분 이후에만 허용한다.
export async function simulatePlans(device,snapshot,plans,signal){
  const {integrate}=await import('./integrate.js');
  const {copyState,trial}=await import('../transfer.js');
  const {prepare}=await import('../engine.js');
  const {totals}=await import('../inventory.js');
  const {particleBuffers}=await import('../backend.js');
  const study={device},rows=[],n=snapshot.capacity;
  const bytes=particleBuffers(n).total+2*32*37184+131072;
  const width=device?Math.min(4,Math.floor((snapshot.candidateBudget??67108864)/bytes),
    Math.floor(device.limits.maxStorageBufferBindingSize/(64*n)),
    Math.floor(64*device.limits.maxComputeWorkgroupsPerDimension/n)):0;
  const eligible=width>0&&snapshot.model==='pbf'&&!snapshot.pour&&snapshot.cups.length===2;
  async function run(plan,id){
    const start=performance.now();
    const s=copyState(snapshot);
    s.action=structuredClone(plan);s.profile=false;
    let gpu;
    try{
      if(!eligible)throw Error('후보 장치 또는 메모리 한도');
      gpu=await integrate(s,null,null,null,study);
      while(s.action&&s.time-snapshot.time<9-1e-6){
        signal?.throwIfAborted();
        const dt=prepare(s,1,9-(s.time-snapshot.time),true);
        if(!dt)break;
        await gpu.step(dt,s.n);
      }
      const t=totals(s);
      const reason=s.action?'시간 초과':s.obstacle?'충돌':t.residual?'수지 불일치':null;
      return {id,backend:'gpu',status:reason?'fail':'candidate',reason,steps:s.step-snapshot.step,
        usefulMl:t[plan.from?'a':'b']-snapshot.inv.counts[2-plan.from]*s.unit,trayMl:t.tray,time:s.time-snapshot.time,elapsedMs:performance.now()-start};
    }catch(e){
      signal?.throwIfAborted();
      const r=trial(copyState(snapshot),plan);
      return {id,backend:'cpu',status:r.passed?'candidate':'fail',reason:r.reason,fallback:e.message,
        usefulMl:r.receivedMl,trayMl:r.trayMl,time:r.time,steps:r.steps,elapsedMs:performance.now()-start};
    }finally{gpu?.dispose();}
  }
  try{
    for(let i=0;i<plans.length;i+=Math.max(1,width)){
      signal?.throwIfAborted();
      const batch=plans.slice(i,i+Math.max(1,width));
      const settled=await Promise.allSettled(batch.map((p,k)=>run(p,i+k)));
      for(const r of settled){
        if(r.status==='rejected')throw r.reason;
        rows.push({...r.value,bufferBudget:bytes*batch.length});
      }
    }
    return rows;
  }finally{
    for(const field of new Set(study.maps))field.texture.destroy();
  }
}
