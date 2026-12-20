// CPU가 선택한 실제 분할 후보를 WebGPU에서 독립 배치하고 공개 전 계보·체적·좌표를 대조한다.
const source=`
struct Parent {
  point:vec3f, id:u32,
  speed:vec3f, first:u32,
  slot:u32, limit:u32, revision:u32, units:u32
}
struct Child {
  point:vec3f, id:u32,
  speed:vec3f, parent:u32,
  slot:u32, index:u32, revision:u32, units:u32
}
@group(0) @binding(0) var<storage,read> parents:array<Parent>;
@group(0) @binding(1) var<storage,read_write> children:array<Child>;
@compute @workgroup_size(64)
fn preflight(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x/8u;
  if(i>=arrayLength(&parents)){return;}
  let p=parents[i];
  let j=gid.x%8u;
  if(p.slot+8u>p.limit||p.first+7u<p.first||p.units!=8u){return;}
  let delta=select(vec3f(-0.00125),vec3f(0.00125),(vec3u(j)&vec3u(1,2,4))!=vec3u(0));
  children[gid.x]=Child(p.point+delta,p.first+j,p.speed,p.id,p.slot+j,j+1u,p.revision,p.units/8u);
}`;

export async function mixedGpuProbe(){
  const adapter=await globalThis.navigator?.gpu?.requestAdapter();
  if(!adapter)return null;
  const device=await adapter.requestDevice();
  let pipeline;
  try{
    pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{
      module:device.createShaderModule({code:source}),entryPoint:'preflight',
    }});
  }catch(e){device.destroy();throw e;}
  async function check(s){
    const rows=s.pendingSplits;
    if(!rows?.length)return;
    const bytes=rows.length*48;
    const parents=new Float32Array(rows.length*12),ids=new Uint32Array(parents.buffer);
    for(const [i,p] of rows.entries()){
      const k=i*12;
      parents.set(p.point,k);ids[k+3]=p.id;
      parents.set(p.velocity,k+4);ids[k+7]=p.first;
      ids.set([p.slot,s.fine.capacity,p.revision,8],k+8);
    }
    const buffers=[];
    function alloc(size,usage){
      const buffer=device.createBuffer({size,usage});
      buffers.push(buffer);return buffer;
    }
    try{
      const src=alloc(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const out=alloc(bytes*8,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const read=alloc(bytes*8,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(src,0,parents);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:[src,out].map((buffer,binding)=>({binding,resource:{buffer}}))}));
      pass.dispatchWorkgroups(Math.ceil(rows.length/8));pass.end();
      encoder.copyBufferToBuffer(out,0,read,0,bytes*8);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      compareChildren(rows,read.getMappedRange());
      read.unmap();
      s.mixedStats.gpuFamilies+=rows.length;
      rows.length=0;
    }finally{for(const buffer of buffers)buffer.destroy();}
  }
  return {check,dispose:()=>device.destroy()};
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
