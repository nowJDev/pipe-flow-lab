// D2Q9의 아홉 분포를 GPU에 유지하고 동기 구간의 힘과 잔차만 읽는다.
import {d2Directions as dirs,d2Weights as weights,d2Opposite as opp,d2Budget,d2Force,d2Speed,d2Initial} from './d2q9.js';
import {massPlan} from './mass-balance.js';
import {metrics,reduction} from './reduce.js';
import {timed,NumericError} from './webgpu.js';

export function d2Shader({wallRule,inletRule,outletRule,accumulation,population}){
  const shifted=population==='shifted';
  const conservative=wallRule==='conservative';
  const direction=i=>'vec2f('+dirs[i].join(',')+')';
  const copyEdge=dirs.map((_,i)=>`{
    let a=${i}u*p.n+k;
    let c=${direction(i)};
    fout[${i}u*p.n+b]=eq(${weights[i]},c,hb)+fout[a]-eq(${weights[i]},c,h);
  }`).join('\n');
  return `
struct Params { inflow:f32, du:f32, omega:f32, nx:u32, n:u32, ny:u32, odd:f32, measure:u32 }
@group(0) @binding(0) var<storage,read> fin:array<f32>;
@group(0) @binding(1) var<storage,read_write> fout:array<f32>;
@group(0) @binding(2) var<storage,read> links:array<u32>;
@group(0) @binding(3) var<storage,read_write> field:array<vec4f>;
@group(0) @binding(4) var<uniform> p:Params;
@group(0) @binding(5) var<storage,read_write> fault:atomic<u32>;
@group(0) @binding(6) var<storage,read_write> impulses:array<vec2f>;

fn eq(w:f32,c:vec2f,h:vec4f)->f32{
  let s=3.*dot(h.yz,c);
  return ${shifted?'w*((h.x-1.)+h.x*(s+.5*s*s-1.5*dot(h.yz,h.yz)))':'w*h.x*(1.+s+.5*s*s-1.5*dot(h.yz,h.yz))'};
}

fn pull(k:u32, y:i32, row:u32, i:u32, j:u32, c:vec2i, w:f32${conservative?',leak:ptr<function,f32>':''})->f32{
  let offset=bitcast<u32>(c.x+c.y*i32(p.nx));
  if(row!=0u){
    let slot=row+j-2u;
    let q=bitcast<f32>(links[p.n+slot]);
    if(q>0.){
      let a=fin[j*p.n+k];
      var reflected:f32;
      if(q<.5){
        let b=fin[j*p.n+k+offset];
        ${wallRule==='quadratic'||wallRule==='bfl2'?`
        let t=1.-2.*q;
        reflected=q*(2.*q+1.)*a+t*(2.-t)*b-q*t*fin[j*p.n+k+2u*offset];`:`
        reflected=b+2.*q*(a-b);`}
      }else{
        let b=fin[i*p.n+k];
        ${wallRule==='bfl2'?`
        reflected=a/(q*(2.*q+1.))+(2.*q-1.)*(b/q-fin[i*p.n+k+offset]/(2.*q+1.));`:`
        reflected=b+.5/q*(a-b);`}
      }
      ${conservative?'*leak+=reflected-a;':''}
      if(p.measure!=0u){
        // 닫힌 원통에서 합력이 0인 정지 평형을 링크마다 빼고 작은 변화량만 누적한다.
        let delta=${shifted?'a+reflected':'(a-w)+(reflected-w)'};
        let prev=impulses[slot];
        ${accumulation==='kahan'?`
        let inc=delta-prev.y;
        let next=prev.x+inc;
        impulses[slot]=vec2f(next,(next-prev.x)-inc);`:`
        impulses[slot]=vec2f(prev.x+delta,0.);`}
      }
      return reflected;
    }
  }
  if(y-c.y<0||y-c.y>=i32(p.ny)){return fin[j*p.n+k];}
  return fin[i*p.n+k-offset];
}

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) id:vec3u){
  let k=id.x;
  if(k>=p.n){return;}
  let x=k%p.nx;
  let row=links[k];
  if(x==0u||x==p.nx-1u||row==0xffffffffu){return;}
  let y=i32(k/p.nx);
  ${conservative?'var leak=0.;':''}
  ${dirs.slice(1).map(([a,b],j)=>`let f${j+1}=pull(k,y,row,${j+1}u,${opp[j+1]}u,vec2i(${a},${b}),${weights[j+1]}${conservative?',&leak':''});`).join('\n')}
  let f0=fin[k]${conservative?'-leak':''};
  ${conservative?`if(row!=0u && !(${weights.map((w,i)=>`f${i}>=(-${shifted?w:0}f)`).join(' && ')})){atomicOr(&fault,4u);return;}`:''}
  let ${shifted?'dr':'r'}=f0+f1+f2+f3+f4+f5+f6+f7+f8;
  ${shifted?'let r=1.+dr;':''}
  if(!(r>0.)||bitcast<u32>(r)>=0x7f800000u){atomicOr(&fault,1u);return;}
  let u=vec2f(f1-f2+f5-f6+f7-f8,f3-f4+f5-f6-f7+f8)/r;
  let v=u+vec2f(p.du,0.);
  if(!(dot(v,v)<=.25*.25/3.)||bitcast<u32>(dot(v,v))>=0x7f800000u){atomicOr(&fault,2u);return;}
  let h=vec4f(r,v,0.);
  field[k]=h;
  let kinetic=${shifted?'':'1.'}-1.5*dot(u,u);
  let change=-1.5*p.du*(2.*u.x+p.du);
  fout[k]=f0+p.omega*(${shifted?`${weights[0]}*(dr+r*kinetic)`:`r*${weights[0]}*kinetic`}-f0)+r*${weights[0]}*change;
  ${[1,3,5,7].map(i=>`{
    let c=${direction(i)};
    let s=3.*dot(c,u);
    let ds=3.*c.x*p.du;
    let w=${weights[i]}*r;
    let even=p.omega*(${shifted?`${weights[i]}*(dr+r*(kinetic+.5*s*s))`:'w*(kinetic+.5*s*s)'}-.5*(f${i}+f${i+1}))+w*(change+ds*(s+.5*ds));
    let odd=p.odd*(w*s-.5*(f${i}-f${i+1}))+w*ds;
    fout[${i}u*p.n+k]=f${i}+even+odd;
    fout[${i+1}u*p.n+k]=f${i+1}+even-odd;
  }`).join('\n')}
  if(x==1u){
    let b=k-1u;
    let eta=(f32(y)+.5)/f32(p.ny);
    let inlet=6.*p.inflow*eta*(1.-eta);
    let hb=vec4f(r,${inletRule==='face'?'2.*inlet-v.x':'inlet'},0.,0.);
    field[b]=hb;
    ${copyEdge}
  }
}

@compute @workgroup_size(128)
fn outlet(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=p.ny){return;}
  let k=(id.x+1u)*p.nx-2u;
  let b=k+1u;
  let h=field[k];
  let dx=h.y-field[k-1u].y;
  ${outletRule==='face'?`
  let gradient=2.*dx-field[k-1u].y+field[k-2u].y;
  let rho=2.*(1.+(1./p.omega-.5)*gradient)-h.x;`:`
  let rho=1.+(1./p.omega-.5)*dx;`}
  let hb=vec4f(rho,h.y+dx,h.zw);
  field[b]=hb;
  ${copyEdge}
}`;
}

export async function gpuD2(context,grid,config) {
  const {device}=context,{size:n,nx,ny,boundary:b}=grid;
  const budget=d2Budget(grid,device.limits);
  const plan=massPlan(grid,config,dirs,opp);
  const {batch,stride,wallBytes}=budget;
  const header=budget.header+(plan?.bytes??0),allocatedBytes=budget.total+(plan?.total??0);
  if(allocatedBytes>768*2**20||header+16*n>device.limits.maxBufferSize)throw Error('D2Q9 수지 버퍼 한도 초과');
  const B=GPUBufferUsage,buffers=[];
  let closed=false;
  function allocate(size,usage,data){
    const buffer=device.createBuffer({size,usage:usage|(data?B.COPY_DST:0)});
    buffers.push(buffer);
    if(data)device.queue.writeBuffer(buffer,0,data);
    return buffer;
  }
  function dispose(){closed=true;for(const x of buffers)x.destroy();}
  const rho=new Float32Array(n).fill(1),velocity=new Float32Array(n*3);
  const params=new Float32Array(budget.params/4),ints=new Uint32Array(params.buffer);
  let mass,main,outlet,groups,field,reduce,constants,forces,fault,staging;
  try{
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    try{
      const types=['read-only-storage','storage','read-only-storage','storage','uniform','storage','storage'];
      const bind=device.createBindGroupLayout({entries:types.map((type,binding)=>({
        binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,hasDynamicOffset:binding===4}
      }))});
      const layout=device.createPipelineLayout({bindGroupLayouts:[bind]});
      const module=device.createShaderModule({code:d2Shader(config.solver)});
      [main,outlet]=await Promise.all(['main','outlet'].map(entryPoint=>
        device.createComputePipelineAsync({layout,compute:{module,entryPoint}})));
      const initial=new Float32Array(9*n);
      d2Initial(initial,velocity,grid,config);
      const a=allocate(initial.byteLength,B.STORAGE,initial),z=allocate(initial.byteLength,B.STORAGE);
      const links=new Uint32Array(n+b.q.length);
      links.set(b.map);
      new Float32Array(links.buffer,n*4).set(b.q);
      const map=allocate(links.byteLength,B.STORAGE,links);
      field=allocate(n*16,B.STORAGE|B.COPY_SRC);
      constants=allocate(budget.params,B.UNIFORM|B.COPY_DST);
      fault=allocate(4,B.STORAGE|B.COPY_SRC);
      forces=allocate(wallBytes,B.STORAGE|B.COPY_SRC|B.COPY_DST);
      if(plan)mass=await plan.create(device,allocate,[a,z],map,initial);
      staging=allocate(header+16*n,B.MAP_READ|B.COPY_DST);
      reduce=reduction(context,allocate,n,field,constants);
      groups=[[a,z],[z,a]].map(pair=>device.createBindGroup({layout:bind,
        entries:[...pair,map,field,constants,fault,forces].map((buffer,binding)=>({
          binding,resource:{buffer,size:binding===4?32:buffer.size}
        }))}));
    }finally{
      const errors=await Promise.all([device.popErrorScope(),device.popErrorScope()]);
      if(errors.some(Boolean))throw Error('D2Q9 GPU 준비 실패 · '+errors.find(Boolean).message);
    }
  }catch(e){dispose();throw e;}

  let steps=0,raw;
  async function submit(end,inspect,display){
    await config.checkpoint?.();
    for(let j=steps;j<end;j++){
      const k=(j-steps)*stride/4,s=d2Speed(j+1,config);
      params[k]=s;params[k+1]=s-d2Speed(j,config);
      params[k+2]=config.conditions.levels[0].omega;
      ints[k+3]=nx;ints[k+4]=n;ints[k+5]=ny;
      params[k+6]=config.conditions.levels[0].odd;ints[k+7]=Number(j>=config.ramp);
    }
    if(end>steps)device.queue.writeBuffer(constants,0,params.buffer,0,(end-steps)*stride);
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    for(let j=steps;j<end;j++){
      mass?.encode(pass,j);
      pass.setPipeline(main);
      pass.setBindGroup(0,groups[j%2],[(j-steps)*stride]);
      pass.dispatchWorkgroups(Math.ceil(n/128));
      pass.setPipeline(outlet);
      pass.dispatchWorkgroups(Math.ceil(ny/128));
    }
    if(inspect){reduce.encode(pass);mass?.inspect(pass);}
    pass.end();
    encoder.copyBufferToBuffer(fault,0,staging,0,4);
    if(inspect){
      encoder.copyBufferToBuffer(reduce.stats,0,staging,4,16);
      encoder.copyBufferToBuffer(forces,0,staging,20,wallBytes);
      encoder.clearBuffer(forces);
      mass?.copy(encoder,staging,budget.header);
    }
    if(display)encoder.copyBufferToBuffer(field,0,staging,header,16*n);
    device.queue.submit([encoder.finish()]);
    const length=display?header+16*n:inspect?header:4;
    await timed(staging.mapAsync(GPUMapMode.READ,0,length),5000);
    try{
      if(context.failed)throw Error(context.failed);
      if(closed)throw Error('D2Q9 GPU 계산 중단');
      const data=staging.getMappedRange(0,length);
      const flag=new Uint32Array(data,0,1)[0];
      if(flag&4)throw new NumericError('보존형 반사 후 음수 또는 비유한 분포');
      if(flag)throw new NumericError(flag&1?'D2Q9 밀도 오류':'D2Q9 마하수 한계 초과');
      steps=end;
      if(display){
        const values=new Float32Array(data,header);
        for(let k=0;k<n;k++){
          rho[k]=values[4*k];
          velocity[3*k]=values[4*k+1];
          velocity[3*k+1]=values[4*k+2];
        }
      }
      if(inspect){
        mass?.read(data,budget.header);
        raw=d2Force(b,new Float32Array(data,20,wallBytes/4),2,end===config.maxSteps);
        return metrics(new Float32Array(data,4,4));
      }
    }finally{staging.unmap();}
  }
  async function advance(from,to,inspect=false,display=true){
    if(context.failed||closed)throw Error(context.failed||'D2Q9 GPU 계산 중단');
    if(steps!==from||!Number.isSafeInteger(to)||to<=from)throw Error('D2Q9 스텝 불일치');
    while(to-steps>batch)await submit(steps+batch,false,false);
    return submit(to,inspect,display);
  }
  return {grid,field,rho,velocity,advance,dispose,readField:()=>submit(steps,false,true),allocatedBytes,massBalance:mass?.massBalance,
    takeLoads(){const value=raw;raw=undefined;return value;}};
}
