// 수렴 검사에서 속도 변화량과 양 끝의 유량을 두 번에 걸쳐 합산한다.
export const reduceCode = `
@group(0) @binding(0) var<storage,read> field:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> previous:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> partial:array<vec4f>;
@group(0) @binding(3) var<storage,read_write> stats:array<vec4f>;
struct Params { inflow:f32, du:f32, omega:f32, nx:u32 };
@group(0) @binding(4) var<uniform> p:Params;
@group(0) @binding(5) var<storage,read> mask:array<u32>;
var<workgroup> sums:array<vec4f,128>;
fn combine(i:u32,v:vec4f) {
 sums[i]=v;
 for(var j=64u;j>0u;j>>=1u) {
   workgroupBarrier();
   if(i<j){sums[i]+=sums[i+j];}
 }
}
@compute @workgroup_size(128)
fn first(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) i:u32) {
 let k=id.x;
 var v=vec4f(0.);
 if(k<arrayLength(&field) && (arrayLength(&mask)==1u || mask[k]!=0u)){
   let f=field[k];
   let u=f.yzw;
   let d=u-previous[k].yzw;
   previous[k]=f;
   let x=k%p.nx;
   v=vec4f(dot(d,d),dot(u,u),select(0.,f.x*u.x,x==1u),select(0.,f.x*u.x,x==p.nx-2u));
 }
 combine(i,v);
 if(i==0u){partial[k/128u]=sums[0];}
}
@compute @workgroup_size(128)
fn last(@builtin(local_invocation_index) i:u32){
 var v=vec4f(0.);
 for(var k=i;k<arrayLength(&partial);k+=128u){v+=partial[k];}
 combine(i,v);
 if(i==0u){stats[0]=sums[0];}
}`;

export function metrics([delta,norm,input,output]) {
  return {residual:Math.sqrt(delta/Math.max(norm,1e-20)),
    fluxImbalance:Math.abs(input-output)/Math.max(Math.abs(input),1e-10)};
}

export async function reducers(device,deltaField=false,compensated=false) {
  let code=deltaField?reduceCode.replaceAll('f.x*u.x','(1.+f.x)*u.x'):reduceCode;
  if(compensated)code=code.replace('for(var k=i;k<arrayLength(&partial);k+=128u){v+=partial[k];}',`
 var correction=vec4f(0.);
 for(var k=i;k<arrayLength(&partial);k+=128u){
   let term=partial[k]-correction;
   let next=v+term;
   correction=(next-v)-term;
   v=next;
 }`);
  const module = device.createShaderModule({code});
  return Promise.all(['first','last'].map(entryPoint=>
    device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})));
}

export function reduction(context, allocate, n, field, constants, active) {
  const {device, reduce:[first,last]} = context;
  const count = Math.ceil(n/128), usage = GPUBufferUsage.STORAGE;
  const previous = allocate(n*16,usage);
  const partial = allocate(count*16,usage);
  const stats = allocate(16,usage|GPUBufferUsage.COPY_SRC);
  const mask = active ? allocate(n*4,usage,Uint32Array.from(active)) : stats;
  const buffers = [field,previous,partial,stats,constants,mask];
  function group(pipeline, ids) {
    return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:ids.map(binding=>({binding,resource:{buffer:buffers[binding],size:binding===4?32:binding===5&&!active?4:undefined}}))});
  }
  const a=group(first,[0,1,2,4,5]), b=group(last,[2,3]);
  function encode(pass) {
    pass.setPipeline(first);
    pass.setBindGroup(0,a);
    pass.dispatchWorkgroups(count);
    pass.setPipeline(last);
    pass.setBindGroup(0,b);
    pass.dispatchWorkgroups(1);
  }
  return {stats,encode};
}
