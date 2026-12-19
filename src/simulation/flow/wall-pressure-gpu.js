// 동기화된 격자 밀도에 QR 절편 가중치를 적용하고 CPU 기준과 대조한다.
import { timed } from './webgpu.js';
import { U } from './lbm.js';

const code=`
@group(0) @binding(0) var<storage,read> field:array<vec4f>;
@group(0) @binding(1) var<storage,read> offsets:array<u32>;
@group(0) @binding(2) var<storage,read> cells:array<u32>;
@group(0) @binding(3) var<storage,read> weights:array<f32>;
@group(0) @binding(4) var<storage,read_write> cp:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u) {
  let k=id.x;
  if(k>=arrayLength(&cp)){return;}
  var sum=0.0;
  var correction=0.0;
  for(var j=offsets[k];j<offsets[k+1u];j++) {
    let term=(field[cells[j]].x-1.0)*weights[j]-correction;
    let next=sum+term;
    correction=(next-sum)-term;
    sum=next;
  }
  cp[k]=sum*${2/(3*U**2)};
}`;

export async function gpuPressure(context,level,{offsets,cells,weights},budget) {
  const {device}=context, {limits}=device, B=GPUBufferUsage;
  const size=4*(offsets.length-1);
  const allocatedBytes=offsets.byteLength+cells.byteLength+weights.byteLength+2*size;
  if(allocatedBytes>budget || Math.max(size,cells.byteLength,offsets.byteLength)>
      Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize) ||
      Math.ceil(size/256)>limits.maxComputeWorkgroupsPerDimension || limits.maxStorageBuffersPerShaderStage<5)
    throw Error('벽면 압력 GPU 예산 초과');
  const buffers=[];
  function allocate(bytes,usage,data) {
    const buffer=device.createBuffer({size:bytes,usage});
    buffers.push(buffer);
    if(data) device.queue.writeBuffer(buffer,0,data);
    return buffer;
  }
  device.pushErrorScope('validation');
  device.pushErrorScope('out-of-memory');
  try {
    const pipeline=context.wallPipeline??=await device.createComputePipelineAsync({
      layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint:'main'},
    });
    const inputs=[offsets,cells,weights].map(data=>allocate(data.byteLength,B.COPY_DST|B.STORAGE,data));
    const output=allocate(size,B.STORAGE|B.COPY_SRC);
    const staging=allocate(size,B.MAP_READ|B.COPY_DST);
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[level.field,...inputs,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const encoder=device.createCommandEncoder(), pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(Math.ceil(size/256));
    pass.end();
    encoder.copyBufferToBuffer(output,0,staging,0,size);
    device.queue.submit([encoder.finish()]);
    await timed(staging.mapAsync(GPUMapMode.READ),3000);
    const values=new Float32Array(staging.getMappedRange()).slice();
    staging.unmap();
    return {values,allocatedBytes};
  } finally {
    for(const buffer of buffers) buffer.destroy();
    const errors=await Promise.all([device.popErrorScope(),device.popErrorScope()]);
    if(context.failed || errors.some(Boolean)) throw Error(context.failed || errors.find(Boolean).message);
  }
}
