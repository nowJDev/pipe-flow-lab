// 표본마다 한 작업 그룹에서 열 피벗 QR을 풀고 불안정한 행은 CPU에 맡긴다.
import { timed } from './webgpu.js';

const shader=`
@group(0) @binding(0) var<storage,read> offsets:array<u32>;
@group(0) @binding(1) var<storage,read> points:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> weights:array<f32>;

var<workgroup> q:array<array<f32,96>,10>;
var<workgroup> root:array<f32,96>;
var<workgroup> length2:array<f32,10>;
var<workgroup> perm:array<u32,10>;
var<workgroup> r:array<array<f32,10>,10>;
var<workgroup> z:array<f32,10>;
var<workgroup> inverseNorm:f32;
var<workgroup> diagonal:f32;
var<workgroup> invalid:u32;

fn product(a:u32,b:u32,count:u32)->f32 {
  var s=0.;
  for(var i=0u;i<count;i++){s+=q[a][i]*q[b][i];}
  return s;
}

@compute @workgroup_size(16)
fn main(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32) {
  let start=offsets[group.x];
  let count=offsets[group.x+1u]-start;
  for(var i=lane;i<count;i+=16u){
    let p=points[start+i].xyz;
    let x=p.x;let y=p.y;let h=p.z;
    let b=array<f32,10>(1.,x,y,h,x*x,y*y,h*h,x*y,y*h,h*x);
    let w=inverseSqrt(1.+dot(p,p));
    root[i]=w;
    for(var j=0u;j<10u;j++){q[j][i]=w*b[j];}
  }
  workgroupBarrier();
  var activeColumn=lane<10u;
  if(activeColumn){
    let norm=sqrt(product(lane,lane,count));
    if(lane==0u){inverseNorm=1./norm;}
    for(var i=0u;i<count;i++){q[lane][i]/=max(norm,1e-20);}
  }
  for(var k=0u;k<10u;k++){
    if(lane<10u){
      var size2=-1.;
      if(activeColumn){size2=product(lane,lane,count);}
      length2[lane]=size2;
    }
    workgroupBarrier();
    if(lane==0u){
      var pivot=0u;
      for(var j=1u;j<10u;j++){if(length2[j]>length2[pivot]){pivot=j;}}
      perm[k]=pivot;
      // 열 정규화 후 첫 피벗은 약 1이다. FP32에서는 작은 피벗을 보수적으로 제외한다.
      if(!(length2[pivot]>=1e-6)){invalid=1u;}
      diagonal=sqrt(max(length2[pivot],1e-6));
      var rhs=select(0.,inverseNorm,pivot==0u);
      for(var j=0u;j<k;j++){rhs-=r[j][pivot]*z[j];}
      z[k]=rhs/diagonal;
    }
    workgroupBarrier();
    let pivot=perm[k];
    activeColumn=activeColumn && lane!=pivot;
    for(var i=lane;i<count;i+=16u){q[pivot][i]/=diagonal;}
    workgroupBarrier();
    if(activeColumn){
      // 수정 그람-슈미트에서 같은 열을 한 번 더 직교화해 단정밀도 소실을 줄인다.
      var total=0.;
      for(var iteration=0u;iteration<2u;iteration++){
        let proj=product(pivot,lane,count);
        total+=proj;
        for(var i=0u;i<count;i++){q[lane][i]-=proj*q[pivot][i];}
      }
      r[k][lane]=total;
    }
  }
  for(var i=lane;i<count;i+=16u){
    var sum=0.;
    for(var j=0u;j<10u;j++){sum+=z[j]*q[perm[j]][i];}
    weights[start+i]=select(sum*root[i],0.,invalid!=0u);
  }
}`;

// 가중합이 상수 1을 재현하고 비상수 기저에서 0인지 독립 검사한다.
export function validWeights(points,weights) {
  if(weights?.length!==points.length||points.length<10)return false;
  const residual=new Float64Array(10);
  residual[0]=-1;
  for(let i=0;i<points.length;i++){
    const [x,y,z]=points[i], w=weights[i];
    residual[0]+=w;
    residual[1]+=w*x;
    residual[2]+=w*y;
    residual[3]+=w*z;
    residual[4]+=w*x*x;
    residual[5]+=w*y*y;
    residual[6]+=w*z*z;
    residual[7]+=w*x*y;
    residual[8]+=w*y*z;
    residual[9]+=w*z*x;
  }
  return residual.every(v=>Math.abs(v)<=1e-5);
}

export async function gpuQR(context,rows,budget=Infinity) {
  if(rows.length>1024)throw RangeError('GPU QR은 배치당 1024행 이하입니다.');
  const weights=Array(rows.length).fill(null);
  const selected=[],offsets=[0];
  for(const [i,row] of rows.entries()){
    const p=row?.points;
    if(row?.order!==2||row.regularization||row.lambda||!p||p.length<10||p.length>96||
       !p.every(v=>v.length===3&&v.every(x=>Number.isFinite(Math.fround(x))))) continue;
    selected.push(i);
    offsets.push(offsets.at(-1)+p.length);
  }
  if(!selected.length) return {weights,allocatedBytes:0};
  const count=offsets.at(-1),size=count*4;
  const allocatedBytes=offsets.length*4+count*16+size*2;
  if(!(allocatedBytes<=budget)) throw RangeError('GPU QR 메모리 예산 초과');
  const {device}=context,{limits}=device;
  if(selected.length>limits.maxComputeWorkgroupsPerDimension||
      count*16>Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize))
    throw RangeError('GPU QR 장치 한도 초과');
  const points=new Float32Array(count*4);
  for(const [k,i] of selected.entries()){
    rows[i].points.forEach((p,j)=>points.set(p,4*(offsets[k]+j)));
  }
  const B=GPUBufferUsage,buffers=[];
  function allocate(size,usage,data){
    const buffer=device.createBuffer({size,usage});
    buffers.push(buffer);
    if(data) device.queue.writeBuffer(buffer,0,data);
    return buffer;
  }
  let staging,scopes;
  device.pushErrorScope('validation');
  device.pushErrorScope('out-of-memory');
  try {
    const pipeline=context.wallQR??=device.createComputePipeline({
      layout:'auto',compute:{module:device.createShaderModule({code:shader}),entryPoint:'main'}});
    const starts=allocate(offsets.length*4,B.STORAGE|B.COPY_DST,Uint32Array.from(offsets));
    const input=allocate(points.byteLength,B.STORAGE|B.COPY_DST,points);
    const output=allocate(size,B.STORAGE|B.COPY_SRC);
    staging=allocate(size,B.MAP_READ|B.COPY_DST);
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[starts,input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(selected.length);
    pass.end();
    encoder.copyBufferToBuffer(output,0,staging,0,size);
    device.queue.submit([encoder.finish()]);
    scopes=Promise.all([device.popErrorScope(),device.popErrorScope()]);
    await timed(staging.mapAsync(GPUMapMode.READ),5000);
    const result=new Float32Array(staging.getMappedRange());
    for(const [k,i] of selected.entries()){
      const w=result.subarray(offsets[k],offsets[k+1]);
      if(validWeights(rows[i].points,w)) weights[i]=w.slice();
    }
    return {weights,allocatedBytes};
  } finally {
    if(staging?.mapState==='mapped') staging.unmap();
    for(const b of buffers)b.destroy();
    const errors=await (scopes??Promise.all([device.popErrorScope(),device.popErrorScope()]));
    if(context.failed||errors.some(Boolean)) throw Error(context.failed||errors.find(Boolean).message);
  }
}
