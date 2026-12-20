// 기체 이웃 쌍에 최소 라벨을 전파하고 마지막 변경 플래그와 라벨을 호스트에서 확인한다.
const code=`
@group(0) @binding(0) var<storage,read> edges:array<vec2u>;
@group(0) @binding(1) var<storage,read_write> labels:array<atomic<u32>>;
@compute @workgroup_size(64)
fn relax(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&edges)){return;}
  let pair=edges[gid.x]+vec2u(1u);
  let label=min(atomicLoad(&labels[pair.x]),atomicLoad(&labels[pair.y]));
  let a=atomicMin(&labels[pair.x],label);
  let b=atomicMin(&labels[pair.y],label);
  if(a>label||b>label){atomicStore(&labels[0],1u);}
}`;
export async function labelGas(device,s,pairs,signal){
  const edges=[];
  for(let k=0;k<pairs.count;k++){
    const i=pairs.a[k],j=pairs.b[k];
    if(s.phase[i]&&s.phase[j]&&pairs.r[k]<=1.5)edges.push(i,j);
  }
  const labels=Uint32Array.from({length:s.n+1},(_,i)=>i);
  if(!edges.length)return {labels:labels.slice(1),converged:true,passes:0};
  const groups=Math.ceil(edges.length/128),limit=Math.min(device.limits.maxBufferSize,device.limits.maxStorageBufferBindingSize);
  if(groups>device.limits.maxComputeWorkgroupsPerDimension||Math.max(edges.length*4,labels.byteLength)>limit)
    throw RangeError('기체 연결 격자 한도 초과');
  const pipeline=await device.createComputePipelineAsync({layout:'auto',
    compute:{module:device.createShaderModule({code}),entryPoint:'relax'}});
  const U=GPUBufferUsage,owned=[];
  function make(size,usage){
    const buffer=device.createBuffer({size,usage});
    owned.push(buffer);
    return buffer;
  }
  try{
    const input=make(edges.length*4,U.STORAGE|U.COPY_DST);
    const output=make(labels.byteLength,U.STORAGE|U.COPY_DST|U.COPY_SRC);
    const read=make(labels.byteLength,U.COPY_DST|U.MAP_READ);
    device.queue.writeBuffer(input,0,new Uint32Array(edges));
    device.queue.writeBuffer(output,0,labels);
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
    let passes=0;
    while(passes<s.n){
      signal?.throwIfAborted();
      const encoder=device.createCommandEncoder();
      for(let j=0;j<8&&passes<s.n;j++,passes++){
        encoder.clearBuffer(output,0,4);
        const pass=encoder.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(groups);pass.end();
      }
      encoder.copyBufferToBuffer(output,0,read,0,labels.byteLength);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      labels.set(new Uint32Array(read.getMappedRange()));read.unmap();
      if(!labels[0])break;
    }
    signal?.throwIfAborted();
    return {labels:labels.slice(1),converged:!labels[0],passes};
  }finally{for(const buffer of owned)buffer.destroy();}
}
