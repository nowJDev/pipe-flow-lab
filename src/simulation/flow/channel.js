// 평행 평판 사이의 완전 발달 유동에서 유한체적 운동량·k·ω 방정식을 푼다.
// 표준 SST 계수와 벽 조건 출처 https://tmbwg.github.io/turbmodels/sst.html
import {betaStar,sst,wallFrequency} from './sst.js';

// 중심선에서 유속 구배와 두 난류 스칼라의 플럭스가 0이다. 벽까지는 반 셀 거리다.
function solve(diffusion,source,sink,h,wallValue,nu){
  const n=source.length,upper=new Float64Array(n),x=new Float64Array(n);
  let left=2*nu/h**2;
  for(let i=0;i<n;i++){
    const right=i+1<n?(diffusion[i]+diffusion[i+1])/(2*h**2):0;
    const divisor=left+right+sink[i]-left*(upper[i-1]??0);
    upper[i]=right/divisor;
    x[i]=(source[i]+left*(x[i-1]??wallValue))/divisor;
    left=right;
  }
  for(let i=n-2;i>=0;i--)x[i]+=upper[i]*x[i+1];
  return x;
}

function closure({velocity,k,omega,nu,h,wallOmega}){
  const n=k.length, array=()=>new Float64Array(n);
  const nut=array(),dk=array(),dw=array(),pk=array(),pw=array(),sk=array(),sw=array();
  const slope=(a,i,wall=0)=>((a[i+1]??a[i])-(a[i-1]??(2*wall-a[i])))/(2*h);
  const shear=array();
  for(let i=0;i<n;i++){
    const y=(i+.5)*h,w=omega[i],s=shear[i]=Math.abs(slope(velocity,i));
    const r=sst(k[i],w,y,nu,s*s,s,slope(k,i)*slope(omega,i,wallOmega));
    nut[i]=r.nut;dk[i]=r.dk;dw[i]=r.dw;
    pk[i]=r.pk;pw[i]=r.pw;sk[i]=r.sk;sw[i]=r.sw;
  }
  return {nut,dk,dw,sk,sw,pk,pw,shear};
}

// 평행 유동에서는 연속식이 항등적으로 성립한다. 축 방향의 압력 구배를 일정하게 지정한다.
export function channel({cells=128,turbulent=true,iterations=3000,halfHeightM=.01,
  densityKgM3=1.2,muPaS=.000018,reTau=180}={}){
  if(!Number.isInteger(cells)||cells<8||cells>2048||!Number.isInteger(iterations)||iterations<1||
      iterations>10000||![densityKgM3,muPaS,halfHeightM,reTau].every(v=>Number.isFinite(v)&&v>0))
    throw RangeError('채널 격자·물성 또는 반복 한도 오류');
  const nu=muPaS/densityKgM3,h=halfHeightM/cells,uTau=reTau*nu/halfHeightM;
  const forcing=uTau**2/halfHeightM,gradientPaM=densityKgM3*forcing;
  const full=x=>new Float64Array(cells).fill(x);
  const velocity=full(0),k=full(uTau**2/Math.sqrt(betaStar)),omega=full(0);
  const wallOmega=wallFrequency(nu,h/2),state={velocity,k,omega,nu,h,wallOmega};
  for(let i=0;i<cells;i++){
    const y=(i+.5)*h;
    velocity[i]=uTau*Math.log1p(.41*y*uTau/nu)/.41;
    omega[i]=uTau/(.41*y*Math.sqrt(betaStar));
  }
  let residual=Infinity,steps=0;
  for(;steps<iterations&&residual>1e-8;steps++){
    const {nut,dk,dw,pk,pw,sk,sw}=turbulent?closure(state):{nut:full(0)};
    const next=solve(nut.map(v=>nu+v),full(forcing),full(0),h,0,nu);
    residual=0;
    function apply(target,values){
      for(let i=0;i<cells;i++){
        const change=values[i]-target[i];
        residual=Math.max(residual,Math.abs(change)/Math.max(1e-20,Math.abs(values[i])));
        target[i]+=change*(turbulent ? .2 : 1);
      }
    }
    apply(velocity,next);
    if(turbulent){
      apply(k,solve(dk,pk,sk,h,0,nu));
      apply(omega,solve(dw,pw,sw,h,wallOmega,nu));
    }
    if(!Number.isFinite(residual))throw Error('채널 수치 발산');
  }
  const {nut,shear}=turbulent?closure(state):{nut:full(0)};
  const wallShearPa=muPaS*velocity[0]*2/h;
  const balance=Math.abs(wallShearPa-gradientPaM*halfHeightM)/(gradientPaM*halfHeightM);
  const bulkMs=velocity.reduce((s,v)=>s+v,0)/cells;
  const velocityError=turbulent?null:Math.abs(bulkMs-forcing*halfHeightM**2/(3*nu));
  return {cells,steps,turbulent,nu,h,halfHeightM,gradientPaM,wallShearPa,bulkMs,balance,velocityError,
    yPlus:uTau*h/(2*nu),residual,converged:residual<=1e-8&&balance<1e-5,velocity,nut,
    ...(turbulent?{k,omega,shear}:{})};
}

// CPU가 수렴한 채널에서 난류 동점성 계수의 셀별 WGSL 계산만 대조한다.
export async function verifyChannelGPU(device,row){
  if(!device||!row.turbulent||!row.converged)return {status:'incomparable',reason:'WebGPU와 수렴한 SST 결과 필요'};
  const input=new Float32Array(row.cells*4);
  for(let i=0;i<row.cells;i++)input.set([row.k[i],row.omega[i],row.shear[i],(i+.5)*row.h],4*i);
  const code=`
    @group(0) @binding(0) var<storage,read> x:array<vec4f>;
    @group(0) @binding(1) var<storage,read_write> outNu:array<f32>;
    @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
      let i=id.x;
      if(i>=arrayLength(&x)){return;}
      let p=x[i];
      let arg=max(2.0*sqrt(p.x)/(0.09*p.y*p.w),500.0*${row.nu}/(p.w*p.w*p.y));
      outNu[i]=0.31*p.x/max(0.31*p.y,p.z*tanh(arg*arg));
    }`;
  const pipeline=await device.createComputePipelineAsync({layout:'auto',
    compute:{module:device.createShaderModule({code}),entryPoint:'main'}});
  const buffers=[];
  const make=(size,usage)=>{
    const buffer=device.createBuffer({size,usage});
    buffers.push(buffer);
    return buffer;
  };
  try{
    const bytes=row.cells*4;
    const src=make(input.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
    const dst=make(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
    const read=make(bytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(src,0,input);
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[src,dst].map((buffer,binding)=>({binding,resource:{buffer}}))}));
    pass.dispatchWorkgroups(Math.ceil(row.cells/64));
    pass.end();
    encoder.copyBufferToBuffer(dst,0,read,0,bytes);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const values=new Float32Array(read.getMappedRange());
    const maxRelative=values.reduce((peak,x,i)=>Math.max(peak,Math.abs(x-row.nut[i])/Math.max(1e-20,row.nut[i])),0);
    read.unmap();
    return {status:maxRelative<=1e-5?'pass':'fail',cells:row.cells,maxRelative};
  }finally{for(const b of buffers)b.destroy();}
}

// 채널 양쪽 벽에서 같은 거리의 점에 동일한 1차원 해를 지정한다.
export function initialFields(mesh,reference){
  const {velocity,h,halfHeightM,bulkMs,k,omega,gradientPaM,pressurePa=0,periodic=false}=reference;
  if(mesh.geometryId!=='channel'||!reference.converged||!(halfHeightM>0&&h>0&&bulkMs>0))
    throw RangeError('수렴한 채널 기준해 필요');
  const end=mesh.faces.find(f=>f.type==='outlet').center[0];
  const fields=mesh.cells.map(({wallDistance:y,center})=>{
    if(!(y>0&&y<=halfHeightM))throw RangeError('채널 반폭·격자 불일치');
    const r=Math.max(0,Math.min(velocity.length-1,y/h-.5)),i=Math.floor(r);
    const at=a=>a[i]+(r-i)*((a[i+1]??a[i])-a[i]);
    return {u:[at(velocity),0,0],p:pressurePa+(periodic?0:gradientPaM*(end-center[0])),
      ...(k?{k:at(k),omega:at(omega)}:{})};
  });
  const scale=bulkMs*mesh.cells.reduce((s,c)=>s+c.V,0)/
    mesh.cells.reduce((s,c,i)=>s+c.V*fields[i].u[0],0);
  for(const a of fields)a.u[0]*=scale;
  return fields;
}
