// 원통 검증에서 한 검사 구간의 링크별 충격량을 복사해 합산 오차만 대조한다.
import {buildCase} from '../src/simulation/flow/benchmarks.js';
import {connect,gpuLattice} from '../src/simulation/flow/webgpu.js';
import {loadShader} from '../src/simulation/flow/load-gpu.js';
import {loadPlan,restLoads} from '../src/simulation/flow/loads.js';

const f=Math.fround;
const zeros=()=>Array(6).fill(0);
export function replay(samples,n,rest){
  const steps=samples.length/(6*n);
  if(!(n>0&&Number.isInteger(n)&&steps>0&&Number.isInteger(steps)))throw RangeError('불완전한 하중 구간');
  const result={reference:zeros(),plain:zeros(),kahan:zeros(),paired:zeros()};
  const tree=new Float32Array(128);
  // 첫 스텝의 힘 부호로 방향을 정한 뒤 반대 방향의 인덱스를 한 번만 짝짓는다.
  const pending=new Map(),pairs=[];
  for(let i=0;i<n;i++){
    const dir=samples.slice(i*6,i*6+3).map(Math.sign);
    const opposite=pending.get(dir.map(x=>-x).join(','));
    if(opposite?.length)pairs.push([i,opposite.pop()]);
    else{
      const key=dir.join(',');
      if(!pending.has(key))pending.set(key,[]);
      pending.get(key).push(i);
    }
  }
  for(const rest of pending.values())for(const i of rest)pairs.push([i]);
  for(let j=0;j<6;j++){
    for(let start=0;start<n;start+=128){
      let plain=0,kahan=0,c=0;
      for(let t=0;t<steps;t++){
        tree.fill(0);
        for(let i=start;i<Math.min(n,start+128);i++){
          const v=samples[6*(n*t+i)+j];
          if(!Number.isFinite(v))throw RangeError('충격량 결측');
          result.reference[j]+=v;
          tree[i-start]=v;
        }
        for(let s=64;s;s>>=1)for(let i=0;i<s;i++)tree[i]+=tree[i+s];
        plain=f(plain+tree[0]);
        const y=f(tree[0]-c),next=f(kahan+y);
        c=f(f(next-kahan)-y);
        kahan=next;
      }
      result.plain[j]+=plain;
      result.kahan[j]+=kahan;
    }
    for(let t=0;t<steps;t++){
      const offset=6*n*t+j;
      for(const [a,b] of pairs)result.paired[j]+=f(samples[offset+6*a]+(b===undefined?0:samples[offset+6*b]));
    }
  }
  if(rest){
    if(rest.length!==6*n)throw RangeError('링크별 정지 충격량 누락');
    const shifted=Float32Array.from(samples,(v,i)=>v-rest[i%rest.length]);
    const centered=replay(shifted,n).kahan;
    for(let i=0;i<rest.length;i++)centered[i%6]+=steps*rest[i];
    result.centered=centered;
  }
  return result;
}

// 개발 서버에서만 수동 호출한다. 작은 고정 사례로 읽기 크기를 제한한다.
export async function captureLoads(collision='trt',d=10){
  if(![10,40].includes(d))throw RangeError('고정 재생은 10·40셀만 지원합니다.');
  const {grid,config}=buildCase('dfg',d,{collision,accumulation:'kahan',uLat:d===40?.02:.04});
  const {data}=loadPlan(grid,config.conditions.reference.originD,true);
  const n=data.length/9,bytes=n*24,groups=Math.ceil(n/128);
  const gpu=await connect(),{device}=gpu,B=GPUBufferUsage;
  let sim;
  try{
    sim=await gpuLattice(gpu,grid,config);
    const end=d===10?18880:160*d/config.conditions.uLat,start=end-config.period;
    for(let i=0;i<start;i+=config.period)await sim.advance(i,i+config.period,true,false);
    const module=device.createShaderModule({code:loadShader('kahan',9,true)});
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    const buffer=(size,usage)=>device.createBuffer({size,usage});
    const links=buffer(data.byteLength,B.STORAGE|B.COPY_DST);
    device.queue.writeBuffer(links,0,data);
    const totals=buffer(64*groups,B.STORAGE),out=buffer(bytes,B.STORAGE|B.COPY_SRC);
    const staging=buffer(bytes*config.period,B.COPY_DST|B.MAP_READ);
    const bindings=sim.populations.map(p=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[p,links,totals,out].map((buffer,binding)=>({binding,resource:{buffer}}))}));
    const encoder=device.createCommandEncoder();
    for(let i=start;i<end;i++){
      const pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,bindings[i%2]);
      pass.dispatchWorkgroups(groups);
      sim.encodeStep(pass,i);
      pass.end();
      encoder.copyBufferToBuffer(out,0,staging,(i-start)*bytes,bytes);
    }
    sim.copy(encoder,true,false);
    device.queue.submit([encoder.finish()]);
    await sim.read(true,false);
    await staging.mapAsync(GPUMapMode.READ);
    try{
      return {n,start,end,gpu:sim.takeLoads(),...replay(new Float32Array(staging.getMappedRange()),n,restLoads(data,9,true))};
    }finally{staging.unmap();}
  }finally{sim?.dispose();device.destroy();}
}
