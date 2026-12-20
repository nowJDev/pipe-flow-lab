// CPU가 선택한 실제 분할 후보를 WebGPU에서 독립 배치하고 공개 전 계보·체적·좌표를 대조한다.
import {pressureKernel} from './mixed-pressure.js';
export async function mixedGpuProbe(){
  const adapter=await globalThis.navigator?.gpu?.requestAdapter();
  if(!adapter)return null;
  const device=await adapter.requestDevice();
  let pressure,split,merge,certify,lost=false;
  device.lost.then(()=>{lost=true;});
  try{
    pressure=await pressureKernel(device);
    const source=await fetch(new URL('./gpu/mixed-layout.wgsl',import.meta.url));
    if(!source.ok)throw Error('혼합 배치 셰이더 읽기 실패');
    const module=device.createShaderModule({code:await source.text()});
    [split,merge,certify]=await Promise.all(['split','merge','certifyLayout'].map(entryPoint=>
      device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})));
  }catch(e){device.destroy();throw e;}

  async function dispatch(rows,joining,limit,full){
    const pipeline=joining?merge:split;
    const data=new Float32Array(rows.length*(joining?8:1)*12),ids=new Uint32Array(data.buffer);
    const size=rows.length*(joining?1:8)*48;
    let k=0;
    for(const p of rows){
      if(!Number.isInteger(p.slot)||p.slot<0||p.slot+(joining?1:8)>limit||p.children.length!==8)
        throw Error('혼합 GPU 배치 한도 초과');
      if(!joining&&p.children.some((c,i)=>c.id!==p.first+i||c.slot!==p.slot+i||c.parent!==p.id||c.index!==i+1||
          c.velocity.some((v,l)=>v!==p.velocity[l])||
          c.point.some((v,l)=>v!==Math.fround(p.point[l]+(i&(1<<l)?.00125:-.00125)))))
        throw Error('혼합 GPU 자식 계보 불일치');
      for(const r of joining?p.children:[p]){
        data.set(r.point,k);ids[k+3]=r.id;
        data.set(r.velocity,k+4);ids[k+7]=joining?p.id:p.first;
        ids.set([p.slot,joining?r.index:limit,p.revision,joining?1:8],k+8);
        k+=12;
      }
    }
    const buffers=[];
    function alloc(size,usage){
      const buffer=device.createBuffer({size,usage});
      buffers.push(buffer);return buffer;
    }
    try{
      const src=alloc(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const out=alloc(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const audit=alloc(16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const read=alloc(full?size:16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(src,0,data);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:[src,out].map((buffer,binding)=>({binding,resource:{buffer}}))}));
      pass.dispatchWorkgroups(Math.ceil(size/48/64));
      if(!full){
        pass.setPipeline(certify);
        pass.setBindGroup(0,device.createBindGroup({layout:certify.getBindGroupLayout(0),
          entries:[src,out,audit].map((buffer,binding)=>({binding,resource:{buffer}}))}));
        pass.dispatchWorkgroups(Math.ceil(rows.length/64));
      }
      pass.end();
      encoder.copyBufferToBuffer(full?out:audit,0,read,0,full?size:16);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      try{
        if(full)(joining?compareParents:compareChildren)(rows,read.getMappedRange());
        else{
          const [error,count,units,revision]=new Uint32Array(read.getMappedRange());
          if(error||count!==rows.length||units!==8*rows.length||revision!==rows.at(-1).revision)
            throw Error('혼합 GPU 가족 승인 요약 불일치');
        }
      }finally{read.unmap();}
      return full?size:16;
    }finally{for(const buffer of buffers)buffer.destroy();}
  }
  async function check(s){
    const additions=s.pendingSplits??[],joins=s.pendingMerges??[];
    const revision=s.mixedStats.revision,step=s.step,seq=s.lastSeq;
    let bytes=0;
    if(joins.length)bytes+=await dispatch(joins,true,s.coarse.capacity,s.fullLayoutAudit);
    if(additions.length)bytes+=await dispatch(additions,false,s.fine.capacity,s.fullLayoutAudit);
    if(revision!==s.mixedStats.revision||step!==s.step||seq!==s.lastSeq)throw Error('혼합 GPU 승인 시점 불일치');
    s.mixedStats.layoutReadBytes=(s.mixedStats.layoutReadBytes??0)+bytes;
    s.mixedStats.gpuFamilies+=additions.length;
    s.mixedStats.gpuMerges+=joins.length;
    additions.length=joins.length=0;
  }
  return {pressure,check,get lost(){return lost;},dispose:()=>device.destroy()};
}

function compareParents(rows,buffer){
  const words=new Uint32Array(buffer),values=new Float32Array(buffer);
  if(buffer.byteLength!==rows.length*48)throw Error('혼합 GPU 병합 크기 불일치');
  for(const [i,p] of rows.entries()){
    const k=i*12;
    if(words[k+3]!==p.id||words[k+7]||words[k+8]!==p.slot||words[k+9]||
       words[k+10]!==p.revision||words[k+11]!==8||
       p.point.some((v,l)=>!(Math.abs(values[k+l]-v)<=5e-8))||
       p.velocity.some((v,l)=>!(Math.abs(values[k+4+l]-v)<=1e-5)))
      throw Error('혼합 GPU 병합 배치 불일치 · 부모 '+p.id);
  }
}

export function compareChildren(rows,buffer){
  const words=new Uint32Array(buffer),values=new Float32Array(buffer);
  if(buffer.byteLength!==rows.length*8*48)throw Error('혼합 GPU 크기 불일치');
  for(const [i,p] of rows.entries())for(let j=0;j<8;j++){
    const k=12*(8*i+j),child=p.children[j];
    if(words[k+3]!==child.id||words[k+7]!==child.parent||words[k+8]!==child.slot||
       words[k+9]!==child.index||words[k+10]!==p.revision||words[k+11]!==1||
       child.point.some((v,l)=>!(Math.abs(values[k+l]-v)<=5e-8))||
       child.velocity.some((v,l)=>values[k+4+l]!==v))
      throw Error('혼합 GPU 자식 배치 불일치 · 부모 '+p.id);
  }
}
