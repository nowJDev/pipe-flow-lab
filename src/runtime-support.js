// API 노출과 공유 메모리 요건을 확인하고 별도 진단에서 실제 연산·읽기를 검사한다.
// 독립 장치 진단이다. 성공 여부를 해석기 속도나 지원 모델 판정으로 재사용하지 않는다.
export async function probeDevice(env=globalThis){
  const start=env.performance.now();
  const result={isolated:env.crossOriginIsolated===true,secure:env.isSecureContext===true,
    status:'unavailable',allocatedBytes:0,limits:null};
  let device,storage,staging,lost;
  try{
    if(!result.secure||!env.navigator?.gpu?.requestAdapter)return result;
    const adapter=await env.navigator.gpu.requestAdapter();
    if(!adapter)return result;
    device=await adapter.requestDevice();
    device.lost.then(info=>{lost=info.message||'장치 손실';});
    const {maxBufferSize,maxStorageBufferBindingSize,maxStorageBuffersPerShaderStage}=device.limits;
    result.limits={maxBufferSize,maxStorageBufferBindingSize,maxStorageBuffersPerShaderStage};
    const B=env.GPUBufferUsage;
    storage=device.createBuffer({size:16,usage:B.STORAGE|B.COPY_SRC|B.COPY_DST});
    staging=device.createBuffer({size:16,usage:B.MAP_READ|B.COPY_DST});
    const module=device.createShaderModule({code:`
      @group(0) @binding(0) var<storage,read_write> a:array<f32>;
      @compute @workgroup_size(4) fn main(@builtin(local_invocation_index) i:u32){
        a[i]=a[i]*a[i]-.25;
      }`});
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:storage}}]});
    device.queue.writeBuffer(storage,0,new Float32Array([0,-.5,1,2]));
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1);pass.end();
    encoder.copyBufferToBuffer(storage,0,staging,0,16);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(env.GPUMapMode.READ);
    const values=new Float32Array(staging.getMappedRange());
    if(lost||![-.25,0,.75,3.75].every((v,i)=>values[i]===v))throw Error(lost||'연산 결과 불일치');
    result.allocatedBytes=storage.size+staging.size;
    result.status='pass';
  }catch(e){
    result.status='failed';result.reason=lost||e.message;
  }finally{
    result.elapsedMs=env.performance.now()-start;
    if(staging?.mapState==='mapped')staging.unmap();
    staging?.destroy();storage?.destroy();device?.destroy();
  }
  return result;
}

export function support(env){
  const reason=!env.crossOriginIsolated?'페이지 격리 없음 · 공유 메모리 미지원':
    typeof env.SharedArrayBuffer!=='function'?'공유 메모리 미지원':
    typeof env.WebAssembly?.Memory!=='function'?'WebAssembly 메모리 미지원':
    typeof env.Worker!=='function'?'하위 Worker 미지원':
    typeof env.Atomics?.wait!=='function'?'Atomics 동기화 미지원':'';
  return {ok:!reason,reason};
}
export function capabilities(env){
  return {shared:support(env).ok,gpu:env.isSecureContext===true&&typeof env.navigator?.gpu?.requestAdapter==='function'};
}
