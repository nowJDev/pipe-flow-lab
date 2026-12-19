// 2대 1 격자 사이의 충돌 후 분포를 변환하고 경계면의 질량과 운동량을 교환한다.
import { tau } from './conditions.js';
import { directions, weights } from './lbm.js';

// f* − feq(u+du) = (1−1/τ) (f−feq(u)). 충돌 전 변환식을 양쪽 BGK 계수로 환산한다.
export const ratio = (d,c) => (tau(2*d,c)-1)/(2*(tau(d,c)-1));

export function rescale(f,scale) {
  const rho=f.reduce((a,b)=>a+b,0);
  const u=[0,1,2].map(j=>f.reduce((a,b,i)=>a+b*directions[i][j],0)/rho);
  const common=1-1.5*u.reduce((a,b)=>a+b*b,0);
  return f.map((v,i)=>{
    const t=3*directions[i].reduce((a,b,j)=>a+b*u[j],0);
    const eq=weights[i]*rho*(common+t+.5*t*t);
    return eq+scale*(v-eq);
  });
}

export function faceDirections(axis,sign) {
  if (![0,1,2].includes(axis) || ![-1,1].includes(sign)) throw RangeError('격자면 방향 오류');
  return directions.flatMap((v,i)=>v[axis]===sign?[i]:[]);
}

function fluxTerms(variant) {
  const term=`
   let reverse=select(j-1,j+1,(j&1)==1);
   let lateral=dot(stride.xyz,c[j])-dn;
   let s=distribution(address(k,child),j,child);
   let t=distribution(address(k-lateral,child),j,child);
   let u=distribution(address(k+dn,child),reverse,child);
   let v=distribution(address(k+dn+lateral,child),reverse,child);
   var go=0.;
   var back=0.;
   if(child){
     go=fine[s]+fine[t];
     back=fine[u]+fine[v];
   }else{
     go=old[s]+old[t];
     back=old[u]+old[v];
   }
   result+=.5*vec4f(go-back,(go+back)*vec3f(c[j]));
  `;
  if(variant==='reference') return `for(var j=1;j<19;j++){
    if(c[j][axis]!=sign){continue;}
    ${term}
  }`;
  const cases=Array.from({length:6},(_,i)=>{
    const ids=faceDirections(i>>1,i%2?-1:1);
    return 'case '+i+': {\n'+ids.map(j=>'{ let j='+j+';'+term+'}').join('\n')+'\n}';
  });
  return 'switch(axis*2+select(0,1,sign<0)){\n'+cases.join('\n')+'\ndefault:{}\n}';
}

const exchange = (variant,sparse,block) => `
struct Params {
 parent:vec4i, child:vec4i, origin:vec4i, counts:vec4i, scale:vec4f
};
@group(0) @binding(0) var<storage,read> old:array<f32>;
@group(0) @binding(1) var<storage,read_write> next:array<f32>;
@group(0) @binding(2) var<storage,read_write> fine:array<f32>;
@group(0) @binding(3) var<storage,read> ids:array<i32>;
@group(0) @binding(4) var<storage,read_write> diff:array<vec4f>;
@group(0) @binding(5) var<storage,read_write> field:array<vec4f>;
@group(0) @binding(6) var<uniform> p:Params;
const c=array<vec3i,19>(${directions.map(d=>'vec3i('+d+')').join(',')});
const w=array<f32,19>(${weights.join(',')});
fn eq(j:i32,r:f32,u:vec3f)->f32{
 let s=3.*dot(vec3f(c[j]),u);
 return w[j]*r*(1.+s+.5*s*s-1.5*dot(u,u));
}
fn address(k:i32,child:bool)->i32{
 ${sparse?`let off=select(p.origin.w,p.counts.w,child);
 if(off==0){return k;}
 return ids[off+k];`:'return k;'}
}
fn distribution(slot:i32,j:i32,child:bool)->i32{
 let n=select(p.parent.w,p.child.w,child);
 ${block?`if(child||p.scale.z==1.){
   let base=(slot>>9u)<<9u;
   return slot+18*base+j*min(512,n-base);
 }`:''}
 return slot+j*n;
}
fn transfer(k:i32,down:bool,halfway:bool){
 let a=p.parent;
 let b=p.child;
 var src=0;
 var dest=0;
 var stride=vec3i(0);
 var t=vec3f(.5);
 if(down){
   dest=ids[k];
   let xyz=vec3i(dest%b.y,dest/b.y%(b.z/b.y),dest/b.z);
   let pos=vec3f(xyz)*.5-1.25;
   let cell=vec3i(floor(pos));
   t=fract(pos);
   src=dot(p.origin.xyz+cell,a.xyz);
   stride=a.xyz;
 }else{
   dest=ids[p.counts.x+2*k];
   src=ids[p.counts.x+2*k+1];
   stride=b.xyz;
 }
 var f:array<f32,19>;
 var rho=0.;
 var m=vec3f(0.);
 for(var j=0;j<19;j++){
   var value=0.;
   for(var z=0;z<2;z++){
    for(var y=0;y<2;y++){
     for(var x=0;x<2;x++){
      let v=vec3i(x,y,z);
      let idx=src+dot(v,stride);
      if(down){
       let h=select(1.-t,t,v==vec3i(1));
       let l=distribution(address(idx,false),j,false);
       var sample=old[l];
       if(halfway){sample=.5*(sample+next[l]);}
       value+=h.x*h.y*h.z*sample;
      }else{
       value+=.125*fine[distribution(address(idx,true),j,true)];
      }
     }
    }
   }
   f[j]=value;
   rho+=value;
   m+=value*vec3f(c[j]);
 }
 let u=m/rho;
 for(var j=0;j<19;j++){
   let e=eq(j,rho,u);
   if(down){fine[distribution(address(dest,true),j,true)]=e+p.scale.x*(f[j]-e);}
   else{next[distribution(address(dest,false),j,false)]=e+p.scale.y*(f[j]-e);}
 }
}
@compute @workgroup_size(128)
fn start(@builtin(global_invocation_id) id:vec3u){
 if(i32(id.x)<p.counts.x){transfer(i32(id.x),true,false);}
}
@compute @workgroup_size(128)
fn middle(@builtin(global_invocation_id) id:vec3u){
 if(i32(id.x)<p.counts.x){transfer(i32(id.x),true,true);}
}
@compute @workgroup_size(128)
fn restrictCells(@builtin(global_invocation_id) id:vec3u){
 if(i32(id.x)<p.counts.y){transfer(i32(id.x),false,false);}
}
// 대각선 이동은 가능한 두 축 순서에 절반씩 배분한다. 모서리에서 양쪽 면에 한 번씩 더하지 않는다.
fn flux(k:i32,axis:i32,sign:i32,child:bool)->vec4f{
 let stride=select(p.parent,p.child,child);
 let dn=stride[axis]*sign;
 var result=vec4f(0.);
 ${fluxTerms(variant)}
 return result;
}
fn balance(k:i32,second:bool) {
 let base=p.counts.x+2*p.counts.y+4*k;
 let coarse=ids[base];
 let child=ids[base+1];
 let axis=ids[base+2];
 let sign=ids[base+3];
 let s=p.child[(axis+1)%3];
 let t=p.child[(axis+2)%3];
 let sum=flux(child,axis,sign,true)+flux(child+s,axis,sign,true)
        +flux(child+t,axis,sign,true)+flux(child+s+t,axis,sign,true);
 if(!second){
   diff[k]=flux(coarse,axis,sign,false)-.125*sum;
   return;
 }
 let delta=diff[k]-.125*sum;
 let targetCell=address(coarse,false);
 var actual=vec4f(0.);
 for(var j=0;j<19;j++){
   let i=distribution(targetCell,j,false);
   let v=next[i];
   let d=vec3f(c[j]);
   let adjusted=v+w[j]*(delta.x+3.*dot(d,delta.yzw));
   next[i]=adjusted;
   actual+=(adjusted-v)*vec4f(1.,d);
 }
 let h=field[targetCell];
 let r=h.x+actual.x;
 field[targetCell]=vec4f(r,(h.x*h.yzw+actual.yzw)/r);
 let err=delta-actual;
 diff[k]=vec4f(abs(delta.x),length(delta.yzw),abs(err.x),length(err.yzw));
}
@compute @workgroup_size(128)
fn firstFlux(@builtin(global_invocation_id) id:vec3u){
 if(i32(id.x)<p.counts.z){balance(i32(id.x),false);}
}
@compute @workgroup_size(128)
fn lastFlux(@builtin(global_invocation_id) id:vec3u){
 // 오목한 경계에서 같은 부모 셀의 보정을 여러 스레드가 덮어쓰지 않게 한다.
 let k=i32(id.x);
 if(k>=p.counts.z){return;}
 let base=p.counts.x+2*p.counts.y;
 let owner=ids[base+4*k];
 if(k>0 && ids[base+4*k-4]==owner){return;}
 for(var t=k;t<p.counts.z && ids[base+4*t]==owner;t++){balance(t,true);}
}
// 표시용 장과 독립적으로 계면 오차 네 항만 읽을 수 있게 마지막 한 행으로 축약한다.
var<workgroup> sums:array<vec4f,128>;
@compute @workgroup_size(128)
fn sumFlux(@builtin(local_invocation_index) i:u32){
 var value=vec4f(0.);
 for(var k=i;k<u32(p.counts.z);k+=128u){value+=diff[k];}
 sums[i]=value;
 for(var s=64u;s>0u;s>>=1u){
   workgroupBarrier();
   if(i<s){sums[i]+=sums[i+s];}
 }
 if(i==0u){diff[p.counts.z]=sums[0];}
}`;

export async function exchangePipelines(device,variant='specialized',sparse=false,block=false) {
  // 후보 코드의 오류만 격리한다. 장치 전체의 uncapturederror로 전파하지 않는다.
  device.pushErrorScope('validation');
  try {
    const result=await compileExchange(device,variant,sparse,block);
    return result;
  } finally {
    const validation=await device.popErrorScope();
    if(validation) throw Error(validation.message);
  }
}

async function compileExchange(device,variant,sparse,block) {
  const module=device.createShaderModule({code:exchange(variant,sparse,block)});
  const types=['read-only-storage','storage','storage','read-only-storage','storage','storage','uniform'];
  const layout=device.createBindGroupLayout({entries:types.map((type,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}
  }))});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const stages=['start','middle','restrictCells','firstFlux','lastFlux','sumFlux'];
  const pipelines=await Promise.all(stages.map(entryPoint=>device.createComputePipelineAsync({
    layout:pipelineLayout,compute:{module,entryPoint}
  })));
  return {layout,pipelines,variant};
}

export async function selectExchange(context,variant='specialized',build=exchangePipelines,sparse=false,block=false) {
  const cache=context.exchanges ??= new Map();
  if(context.exchangeFailure) variant='reference';
  const key=block?'block/'+variant:sparse?'sparse/'+variant:variant;
  if(!cache.has(key)) {
    try {
      cache.set(key,await build(context.device,variant,sparse,block));
    } catch(error) {
      if(variant==='reference' || context.failed) throw error;
      context.exchangeFailure='특화 셰이더 준비 실패 · 기준 경로 적용';
      return selectExchange(context,'reference',build,sparse,block);
    }
  }
  return cache.get(key);
}

export function couple(context,parent,child,allocate) {
  const {device,exchange:{layout,pipelines},reduceFlux,doubleRead}=context;
  const {origin,ghosts,covered,faces}=child.grid;
  const B=GPUBufferUsage;
  const base=ghosts.length+covered.length+faces.length;
  const childBase=base+(parent.packed?.map.length??0);
  const index=new Int32Array(childBase+(child.packed?.map.length??0));
  if(parent.packed) index.set(parent.packed.map,base);
  if(child.packed) index.set(child.packed.map,childBase);
  index.set(ghosts);
  index.set(covered,ghosts.length);
  index.set(faces,ghosts.length+covered.length);
  const ids=allocate(index.byteLength,B.STORAGE,index);
  const counts=[ghosts.length,covered.length/2,faces.length/4];
  const bytes=counts[2]*16;
  const diff=allocate(bytes+(reduceFlux?16:0),B.STORAGE|B.COPY_SRC);
  const readBytes=reduceFlux?16:bytes;
  const slots=Array.from({length:reduceFlux&&doubleRead?2:1},()=>allocate(readBytes,B.MAP_READ|B.COPY_DST));
  const shape=({grid:{nx,ny,size},packedSize})=>[1,nx,nx*ny,packedSize??size];
  const data=new Int32Array([...shape(parent),...shape(child),...origin,parent.packed?base:0,...counts,child.packed?childBase:0,0,0,0,0]);
  const factor=ratio(parent.grid.D,parent.conditions);
  new Float32Array(data.buffer).set([factor,1/factor,parent.packed?.block?1:0],16);
  const params=allocate(data.byteLength,B.UNIFORM,data);
  const groups=parent.populations.map((old,i)=>child.populations.map(fine=>device.createBindGroup({
    layout,entries:[old,parent.populations[1-i],fine,ids,diff,parent.field,params]
      .map((buffer,binding)=>({binding,resource:{buffer}}))
  })));
  function dispatch(pass,step,parity,stage,count) {
    pass.setPipeline(pipelines[stage]);
    pass.setBindGroup(0,groups[step%2][parity]);
    pass.dispatchWorkgroups(Math.ceil(count/128));
  }
  return {
    fill(pass,step,half) {
      dispatch(pass,step,half,half,counts[0]);
      dispatch(pass,step,half,3+half,counts[2]);
    },
    sync(pass,step) { dispatch(pass,step,0,2,counts[1]); },
    readBytes,
    reduce(pass) { if(reduceFlux) dispatch(pass,0,0,5,1); },
    copy(encoder,index=0) { encoder.copyBufferToBuffer(diff,reduceFlux?bytes:0,slots[index],0,readBytes); },
    async read(index=0) {
      const staging=slots[index];
      await staging.mapAsync(GPUMapMode.READ);
      try {
        const v=new Float32Array(staging.getMappedRange());
        const sums=[0,0,0,0];
        for(let i=0;i<v.length;i++) sums[i%4]+=v[i];
        return sums;
      } finally { staging.unmap(); }
    },
  };
}
