// CPU가 선택한 실제 분할 후보를 WebGPU에서 독립 배치하고 공개 전 계보·체적·좌표를 대조한다.
import {pressureKernel} from './mixed-pressure.js';
export async function mixedGpuProbe(){
  const adapter=await globalThis.navigator?.gpu?.requestAdapter();
  if(!adapter)return null;
  const device=await adapter.requestDevice();
  let pressure,split,merge,lost=false;
  device.lost.then(()=>{lost=true;});
  try{
    pressure=await pressureKernel(device);
    const source=await fetch(new URL('./gpu/mixed-layout.wgsl',import.meta.url));
    if(!source.ok)throw Error('혼합 배치 셰이더 읽기 실패');
    const module=device.createShaderModule({code:await source.text()});
    [split,merge]=await Promise.all(['split','merge'].map(entryPoint=>
      device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})));
  }catch(e){device.destroy();throw e;}

  async function dispatch(rows,joining,limit){
    const pipeline=joining?merge:split;
    const data=new Float32Array(rows.length*(joining?8:1)*12),ids=new Uint32Array(data.buffer);
    const size=rows.length*(joining?1:8)*48;
    let k=0;
    for(const p of rows){
      if(p.slot+(joining?1:8)>limit)throw Error('혼합 GPU 배치 한도 초과');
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
      const read=alloc(size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(src,0,data);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:[src,out].map((buffer,binding)=>({binding,resource:{buffer}}))}));
      pass.dispatchWorkgroups(Math.ceil(size/48/64));pass.end();
      encoder.copyBufferToBuffer(out,0,read,0,size);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      (joining?compareParents:compareChildren)(rows,read.getMappedRange());
      read.unmap();
    }finally{for(const buffer of buffers)buffer.destroy();}
  }
  async function check(s){
    const additions=s.pendingSplits??[],joins=s.pendingMerges??[];
    const revision=s.mixedStats.revision,step=s.step,seq=s.lastSeq;
    if(joins.length)await dispatch(joins,true,s.coarse.capacity);
    if(additions.length)await dispatch(additions,false,s.fine.capacity);
    if(revision!==s.mixedStats.revision||step!==s.step||seq!==s.lastSeq)throw Error('혼합 GPU 승인 시점 불일치');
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
