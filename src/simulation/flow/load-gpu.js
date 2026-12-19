// 벽 링크별 힘과 모멘트를 작업 그룹 단위로 합쳐 검사 구간마다 전송한다.
import {restLoads} from './loads.js';

export function loadShader(accumulation,stride=9,record=false,{population,forceMode}={}) {
  const shifted=population==='shifted',centered=forceMode==='centered';
  const dir=stride-6;
  if(!['plain','kahan'].includes(accumulation)) throw Error('GPU 합산 방식이 올바르지 않습니다.');
  return `
@group(0) @binding(0) var<storage,read> f:array<f32>;
@group(0) @binding(1) var<storage,read> links:array<f32>;
@group(0) @binding(2) var<storage,read_write> totals:array<vec4f>;
${accumulation==='kahan'?`
fn accumulate(index:u32, value:vec4f){
  let correction=index+arrayLength(&totals)/2u;
  let old=totals[index];
  let y=value-totals[correction];
  let updated=old+y;
  totals[correction]=(updated-old)-y;
  totals[index]=updated;
}`:'fn accumulate(index:u32,value:vec4f){totals[index]+=value;}'}
${record?'@group(0) @binding(3) var<storage,read_write> impulses:array<f32>;':''}
var<workgroup> force:array<vec3f,128>;
var<workgroup> torque:array<vec3f,128>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) i:u32,
        @builtin(workgroup_id) g:vec3u){
  let k=id.x*${stride}u;
  if(k<arrayLength(&links)){
    let out=f[bitcast<u32>(links[k])];
    let other=f[bitcast<u32>(links[k+1])];
    let back=other+links[k+2]*(out-other)${stride===11?'+links[k+4]*(f[bitcast<u32>(links[k+3])]-other)':''};
    let d=k+${dir}u;
    let direction=vec3f(links[d],links[d+1],links[d+2]);
    let w=select(1./36.,1./18.,dot(direction,direction)==1.);
    let j=${centered?(shifted?'out+back':'(out-w)+(back-w)'):(shifted?'out+back+2.*w':'out+back')};
    force[i]=j*direction;
    torque[i]=j*vec3f(links[d+3],links[d+4],links[d+5]);
    ${record?`
    for(var axis=0u;axis<3u;axis++){
      impulses[6u*id.x+axis]=force[i][axis];
      impulses[6u*id.x+axis+3u]=torque[i][axis];
    }`:''}
  }
  for(var s=64u;s>0u;s/=2u){
    workgroupBarrier();
    if(i<s){force[i]+=force[i+s]; torque[i]+=torque[i+s];}
  }
  if(i==0u){
    accumulate(2*g.x,vec4f(force[0],0));
    accumulate(2*g.x+1,vec4f(torque[0],0));
  }
}`;
}

export async function gpuLoads(context,allocate,populations,data,accumulation='plain',stride=9,variant={},reference) {
  const {device}=context,B=GPUBufferUsage;
  const count=Math.ceil(data.length/(128*stride)), bytes=count*32;
  const key='loads-'+accumulation+'-'+stride+'-'+variant.population+'-'+variant.forceMode;
  context[key]??=await device.createComputePipelineAsync({layout:'auto',
    compute:{module:device.createShaderModule({code:loadShader(accumulation,stride,false,variant)}),entryPoint:'main'}});
  const pipeline=context[key];
  const links=allocate(data.byteLength,B.STORAGE,data);
  const totals=allocate(accumulation==='kahan'?bytes*2:bytes,B.STORAGE|B.COPY_SRC|B.COPY_DST);
  const groups=populations.map(f=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[f,links,totals].map((buffer,binding)=>({binding,resource:{buffer}}))}));
  if(variant.forceMode==='centered')reference??=restLoads(data,stride);
  let raw,steps=0;
  return {
    encode(pass,step) {
      steps++;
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
      raw=reference?Array.from(reference,v=>v*steps):Array(6).fill(0);
      steps=0;
      for(let i=0;i<part.length;i+=8) for(let j=0;j<6;j++) raw[j]+=part[i+j+(j>=3?1:0)];
    },
    take(){const result=raw; raw=undefined;return result;},
  };
}
