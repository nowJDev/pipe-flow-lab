// 벽 링크별 힘과 모멘트를 작업 그룹 단위로 합쳐 검사 구간마다 전송한다.
const shader=`
@group(0) @binding(0) var<storage,read> f:array<f32>;
@group(0) @binding(1) var<storage,read> links:array<f32>;
@group(0) @binding(2) var<storage,read_write> totals:array<vec4f>;
var<workgroup> force:array<vec3f,128>;
var<workgroup> torque:array<vec3f,128>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) i:u32,
        @builtin(workgroup_id) g:vec3u){
  let k=id.x*9u;
  if(k<arrayLength(&links)){
    let out=f[bitcast<u32>(links[k])];
    let other=f[bitcast<u32>(links[k+1])];
    let j=out+(other+links[k+2]*(out-other));
    force[i]=j*vec3f(links[k+3],links[k+4],links[k+5]);
    torque[i]=j*vec3f(links[k+6],links[k+7],links[k+8]);
  }
  for(var s=64u;s>0u;s/=2u){
    workgroupBarrier();
    if(i<s){force[i]+=force[i+s]; torque[i]+=torque[i+s];}
  }
  if(i==0u){
    totals[2*g.x]+=vec4f(force[0],0);
    totals[2*g.x+1]+=vec4f(torque[0],0);
  }
}`;

export async function gpuLoads(context,allocate,populations,data) {
  const {device}=context,B=GPUBufferUsage;
  const count=Math.ceil(data.length/(128*9)), bytes=count*32;
  context.loads??=await device.createComputePipelineAsync({layout:'auto',
    compute:{module:device.createShaderModule({code:shader}),entryPoint:'main'}});
  const pipeline=context.loads;
  const links=allocate(data.byteLength,B.STORAGE,data);
  const totals=allocate(bytes,B.STORAGE|B.COPY_SRC|B.COPY_DST);
  const groups=populations.map(f=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[f,links,totals].map((buffer,binding)=>({binding,resource:{buffer}}))}));
  let raw;
  return {
    encode(pass,step) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,groups[step%2]);
      pass.dispatchWorkgroups(count);
    },
    copy(encoder,staging) {
      encoder.copyBufferToBuffer(totals,0,staging,20,bytes);
      encoder.clearBuffer(totals);
    },
    read(buffer) {
      const part=new Float32Array(buffer,20,bytes/4);
      raw=Array(6).fill(0);
      for(let i=0;i<part.length;i+=8) for(let j=0;j<6;j++) raw[j]+=part[i+j+(j>=3?1:0)];
    },
    take(){const result=raw; raw=undefined;return result;},
  };
}
