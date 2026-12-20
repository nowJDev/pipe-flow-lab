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

export function validateRows({offsets,cells,weights},slots){
  if(offsets.length<2||offsets[0]!==0||offsets.at(-1)!==cells.length||cells.length!==weights.length)
    throw Error('벽면 표본 크기 오류');
  for(let i=1;i<offsets.length;i++) if(offsets[i]<offsets[i-1]) throw Error('표본 주소 역순');
  for(let i=0;i<cells.length;i++) if(cells[i]>=slots||!Number.isFinite(weights[i]))
    throw Error('복원 주소 또는 가중치 오류');
  return offsets.length-1;
}

// 구와 외향 반공간의 교집합을 32셀 단위로 압축한다. 임계점은 CPU에서 배정밀도로 재검사한다.
const search=`
@group(0) @binding(0) var<storage,read> points:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> masks:array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&masks)){return;}
  let words=arrayLength(&masks)/(arrayLength(&points)/2u);
  let row=id.x/words;
  let p=points[2u*row];
  let normal=points[2u*row+1u].xyz;
  let reach=u32(points[2u*row+1u].w);
  let w=2u*reach+1u;
  var mask=0u;
  for(var bit=0u;bit<32u;bit++){
    let j=(id.x%words)*32u+bit;
    if(j>=w*w*w){break;}
    let v=vec3f(f32(j%w),f32(j/w%w),f32(j/(w*w)))-vec3f(f32(reach))-p.xyz;
    if(dot(v,v)<=p.w*p.w+0.0001 && dot(normal,v)>=-0.0001){mask |= 1u<<bit;}
  }
  masks[id.x]=mask;
}`;

const reduceWall=`
@group(0) @binding(0) var<storage,read> data:array<vec2f>;
@group(0) @binding(1) var<storage,read_write> sums:array<vec4f>;
var<workgroup> partial:array<vec4f,64>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_index) lane:u32,
  @builtin(workgroup_id) group:vec3u) {
  var v=vec2f(0);
  if(gid.x<arrayLength(&data)){v=data[gid.x];}
  partial[lane]=vec4f(v.x,v.x*abs(v.y),v.x*v.y,select(0.0,1.0,v.x>0.0));
  for(var step=32u;step>0u;step>>=1u) {
    workgroupBarrier();
    if(lane<step){partial[lane]+=partial[lane+step];}
  }
  if(lane==0u){sums[group.x]=partial[0];}
}`;

// 한 해석 세대에서만 두 슬롯을 사용한다. 매핑이 끝나기 전에는 슬롯을 재할당하지 않는다.
export function pressureSession(context,budget){
  const {device}=context,{limits}=device,B=GPUBufferUsage;
  const buffers=new Map(),busy=new Set();
  let bytes=0,peak=0,reads=0,submits=0,allocations=0;
  function buffer(key,size,usage){
    const old=buffers.get(key);
    if(old?.size>=size) return old;
    if(old){bytes-=old.size;old.destroy();buffers.delete(key);}
    if(bytes+size>budget||size>Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize))
      throw Error('벽면 압력 GPU 예산 초과');
    const b=device.createBuffer({size,usage});
    buffers.set(key,b);
    allocations++;
    bytes+=size;
    peak=Math.max(bytes,peak);
    return b;
  }
  async function run(slot,shader,key,inputs,n,field,Type,groups=Math.ceil(n/64)){
    if(busy.has(slot)) throw Error('결과 읽기 슬롯 중복');
    if(groups>limits.maxComputeWorkgroupsPerDimension) throw Error('벽면 작업 그룹 한도 초과');
    busy.add(slot);
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    const size=4*n;
    let staging,scopes;
    try {
      // 동시 실행 사이의 오류 범위가 섞이지 않도록 제출 직후 동기적으로 닫는다.
      const pipeline=context[key]??=device.createComputePipeline({
        layout:'auto',compute:{module:device.createShaderModule({code:shader}),entryPoint:'main'}});
      const resources=inputs.map((data,i)=>{
        const b=buffer(slot+'in'+i,data.byteLength,B.COPY_DST|B.STORAGE);
        device.queue.writeBuffer(b,0,data);
        return {buffer:b,size:data.byteLength};
      });
      if(field) resources.unshift({buffer:field});
      const output=buffer(slot+'out',size,B.STORAGE|B.COPY_SRC);
      staging=buffer(slot+'read',size,B.MAP_READ|B.COPY_DST);
      resources.push({buffer:output,size});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:resources.map((resource,binding)=>({binding,resource}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(groups);
      pass.end();
      encoder.copyBufferToBuffer(output,0,staging,0,size);
      device.queue.submit([encoder.finish()]);
      scopes=Promise.all([device.popErrorScope(),device.popErrorScope()]);
      submits++;
      await timed(staging.mapAsync(GPUMapMode.READ,0,size),5000);
      reads+=size;
      return new Type(staging.getMappedRange(0,size)).slice();
    } finally {
      if(staging?.mapState==='mapped') staging.unmap();
      const errors=await (scopes??Promise.all([device.popErrorScope(),device.popErrorScope()]));
      busy.delete(slot);
      if(context.failed||errors.some(Boolean)) throw Error(context.failed||errors.find(Boolean).message);
    }
  }
  async function neighbors(g,samples,radius){
    if(!(radius>0&&radius<=8))throw RangeError('GPU 탐색 반경 오류');
    const reach=Math.floor(radius+.5),words=Math.ceil((2*reach+1)**3/32);
    const points=new Float32Array(samples.length*8);
    samples.forEach((p,i)=>{
      const origin=g.local(...p.pointD).map(x=>x-Math.round(x));
      points.set([...origin,radius,...g.basis.local(...p.normal),reach],i*8);
    });
    const masks=await run('search',search,'wallSearch',[points],words*samples.length,null,Uint32Array);
    return i=>{
      const list=[];
      for(let k=0;k<words;k++){
        let v=masks[i*words+k];
        while(v){list.push(k*32+31-Math.clz32(v&-v));v&=v-1;}
      }
      return list;
    };
  }
  function apply(level,batch,slot){
    const n=validateRows(batch,level.field.size/16);
    const {offsets,cells,weights}=batch;
    return run(slot,level.deltaRho?code.replace('.x-1.0','.x'):code,
      level.deltaRho?'wallDelta':'wallPipeline',[offsets,cells,weights],n,level.field,Float32Array);
  }
  async function reduce(data){
    const groups=Math.ceil(data.length/128);
    const sums=await run('reduce',reduceWall,'wallReduction',[data],4*groups,null,Float32Array,groups);
    const total=[0,0,0,0];
    for(let k=0;k<sums.length;k++) total[k%4]+=sums[k];
    const [area,absolute,signed,count]=total;
    return {area,absolute,signed,count,groups};
  }
  function dispose(){
    for(const b of buffers.values()) b.destroy();
    buffers.clear();
    return {allocatedBytes:peak,readBytes:reads,submissions:submits,allocations};
  }
  return {neighbors,apply,reduce,dispose,get bytes(){return bytes;}};
}

export async function gpuPressure(context,level,batch,budget) {
  const session=pressureSession(context,budget);
  let values,stats;
  try {values=await session.apply(level,batch,0);}
  finally {stats=session.dispose();}
  return {values,allocatedBytes:stats.allocatedBytes};
}
