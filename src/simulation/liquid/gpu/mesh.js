// 상주 장치 전용 메시 자원과 간접 그리기 인자를 관리한다.
import {triTable} from 'three/addons/objects/MarchingCubes.js';
import {kernel} from '../neighbors.js';
export function meshScan(counts,limit,args){
  let total=0;
  const offsets=counts.map(n=>{const offset=total;total+=n;return offset;});
  args.set([total<=limit?3*total:0,1,0,0]);
  return offsets;
}
export function meshBudget(limits,N,max){
  const largest=Math.max(N**3*8,96*max);
  return N===64&&max>0&&max<=100000&&largest<=Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)
    &&limits.maxComputeWorkgroupsPerDimension>=1024&&limits.maxComputeInvocationsPerWorkgroup>=256;
}
export async function createMesh(device,buffers,args,source,max=100000){
  if(!meshBudget(device.limits,64,max))throw Error('GPU 메시 한도 초과');
  const U=GPUBufferUsage,owned=[];
  function allocate(size,usage=U.STORAGE){
    const buffer=device.createBuffer({size,usage:usage|U.COPY_DST});
    owned.push(buffer);return buffer;
  }
  const dispose=()=>owned.forEach(b=>b.destroy());
  try{
    const layout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({binding,
      visibility:GPUShaderStage.COMPUTE,buffer:{type:!binding?'uniform':[1,3].includes(binding)?'read-only-storage':'storage'}}))});
    const module=device.createShaderModule({code:source});
    const desc=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const pipelines=await Promise.all(['scatter','classify','prefix','emit'].map(entryPoint=>
      device.createComputePipelineAsync({layout:desc,compute:{module,entryPoint}})));
    const config=allocate(64,U.UNIFORM),table=allocate(triTable.byteLength);
    const field=allocate(4*64**3),cells=allocate(8*64**3),sums=allocate(4096);
    const vertex=allocate(96*max,U.VERTEX|U.STORAGE|U.COPY_SRC);
    device.queue.writeBuffer(table,0,triTable);
    const groups=buffers.map(buffer=>device.createBindGroup({layout,entries:[config,buffer,field,table,cells,sums,vertex,args]
      .map((buffer,binding)=>({binding,resource:{buffer}}))}));
    function generateMesh(enc,read,state,selected){
      const {n,d,cups}=state,c=cups[selected];
      if(!n||!c||!['glass','tall','beaker'].includes(c.type)||c.a||c.rx||c.ry)return false;
      const h=(Math.max(c.H,2*c.R)+4*d)/58;
      const f=new Float32Array(16);
      f.set([c.x-32*h,c.y+c.H/2-32*h,c.z-32*h,h,c.x,c.y,c.z,c.R,d,kernel,c.H,selected+1]);
      new Uint32Array(f.buffer).set([n,max],12);
      device.queue.writeBuffer(config,0,f);
      enc.clearBuffer(field);
      const pass=enc.beginComputePass();
      pass.setBindGroup(0,groups[read]);
      const sizes=[Math.ceil(n/64),1024,1,1024];
      pipelines.forEach((pipeline,i)=>{pass.setPipeline(pipeline);pass.dispatchWorkgroups(sizes[i]);});
      pass.end();return true;
    }
    return {generateMesh,vertex,dispose};
  }catch(e){dispose();throw e;}
}
