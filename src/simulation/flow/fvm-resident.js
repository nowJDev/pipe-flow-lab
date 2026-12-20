// 균일 평행 평판의 완전 발달 층류에 한해 축방향 대류항이 상쇄되는 3차원 상주 유한체적법을 실행한다.
import {boxMesh} from './fvm-mesh.js';
import {criteria,diagnostics} from './fvm.js';
import {fvmConditions} from './conditions.js';

export function channelLayout(mesh,input,options){
  const c=fvmConditions(input);
  if(mesh.geometryId!=='channel'||mesh.nonOrthogonal||options.turbulent!==false||options.periodic||
    options.initial?.length||options.adaptive||options.pressure||c.inletPressurePa==null||c.dragAxis[0]!==1)
    throw RangeError('상주 후보는 압력 구동 균일 평행 채널의 층류 전용');
  const counts=[0,1,2].map(d=>new Set(mesh.cells.map(v=>v.center[d])).size);
  const size=counts.map((v,d)=>2*mesh.cells[0].center[d]*v);
  const canonical=boxMesh({geometryId:'channel',counts,size});
  const near=(a,b)=>a.length===b.length&&a.every((x,i)=>Math.abs(x-b[i])<1e-12);
  if(mesh.cells.length!==canonical.cells.length||mesh.faces.length!==canonical.faces.length||
    !mesh.cells.every(({center,V},i)=>near(center,canonical.cells[i].center)&&Math.abs(V/canonical.cells[i].V-1)<1e-9)||
    !mesh.faces.every((f,i)=>{
      const b=canonical.faces[i];
      return b.owner===f.owner&&b.neighbour===f.neighbour&&b.type===f.type&&f.load===b.load&&
        near(b.areaVector,f.areaVector)&&near(b.center,f.center)&&Math.abs(b.distance/f.distance-1)<1e-9;
    }))throw RangeError('상주 채널의 셀 순서와 벽·대칭·압력 경계 불일치');
  return {counts,size,c};
}

export async function solveResidentChannel(device,mesh,input,options){
  const start=performance.now();
  const {counts,size,c}=channelLayout(mesh,input,options);
  const [dx,dy,dz]=size.map((x,d)=>x/counts[d]);
  const drop=c.inletPressurePa-c.pressurePa;
  const {iterations=400,signal}=options,n=mesh.cells.length;
  if(!Number.isSafeInteger(iterations)||iterations<1||iterations>10000||n>4096||
    16*Math.max(iterations,n)>Math.min(device.limits.maxBufferSize,device.limits.maxStorageBufferBindingSize))
    throw RangeError('상주 채널은 소규모 검증 전용');
  const params=new Float32Array([0,0,0,0,drop/size[0]*dy*dy/c.muPaS,c.densityKgM3*dy*dz,
    2*c.muPaS/dy,dx*dz/(c.dynamicPressurePa*c.areaM2),c.muPaS*dx*dz/dy,c.speedMs,drop,.75]);
  new Uint32Array(params.buffer).set([...counts,n]);
  const buffers=[],B=GPUBufferUsage;
  const alloc=(size,usage)=>{
    const b=device.createBuffer({size,usage});
    buffers.push(b);
    return b;
  };
  try{
    const module=device.createShaderModule({code:(await import('./fvm-resident.wgsl?raw')).default});
    const layout=device.createBindGroupLayout({entries:['uniform','read-only-storage','storage','storage','storage']
      .map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
    const descriptor=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const pipelines=await Promise.all(['momentum','summary'].map(entryPoint=>
      device.createComputePipelineAsync({layout:descriptor,compute:{module,entryPoint}})));
    const uniform=alloc(params.byteLength,B.UNIFORM|B.COPY_DST);
    device.queue.writeBuffer(uniform,0,params);
    const states=[0,1].map(()=>alloc(16*n,B.STORAGE|B.COPY_SRC));
    const summaries=alloc(16*iterations,B.STORAGE|B.COPY_SRC),counter=alloc(4,B.STORAGE);
    const read=alloc(16*Math.max(16,n),B.COPY_DST|B.MAP_READ);
    const binds=[0,1].map(i=>device.createBindGroup({layout,entries:
      [uniform,states[i],states[1-i],summaries,counter].map((buffer,binding)=>({binding,resource:{buffer}}))}));
    let converged=false,rounds=0,submitToMapMs=0,initial;
    const history=[];
    while(rounds<iterations&&!converged){
      signal?.throwIfAborted();
      const count=Math.min(16,iterations-rounds);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      for(let j=0;j<count;j++){
        pass.setBindGroup(0,binds[(rounds+j)%2]);
        pass.setPipeline(pipelines[0]);pass.dispatchWorkgroups(Math.ceil(n/64));
        pass.setPipeline(pipelines[1]);pass.dispatchWorkgroups(1);
      }
      pass.end();
      encoder.copyBufferToBuffer(summaries,16*rounds,read,0,16*count);
      const submitted=performance.now();
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      submitToMapMs+=performance.now()-submitted;
      const values=new Float32Array(read.getMappedRange());
      for(let j=0;j<count;j++){
        const [momentum,continuity,Cd,Cl]=values.subarray(4*j,4*j+4);
        if(!Number.isFinite(momentum+continuity+Cd+Cl)||!(Cd>0))throw Error('상주 채널 잔차 오류');
        if(momentum>0)initial??=momentum;
        const relative={momentum:momentum===0?0:momentum/initial,continuity:continuity===0?0:1};
        const stable=relative.momentum<=criteria.relative&&continuity===0;
        history.push({step:++rounds,residuals:{momentum,continuity},relative,stable,Cd,Cl,imbalance:0});
      }
      read.unmap();
      const w=history.slice(-criteria.window);
      converged=w.length===criteria.window&&w.every(h=>h.stable)&&['Cd','Cl'].every(k=>{
        const a=w.map(h=>h[k]);
        return Math.max(...a)-Math.min(...a)<=criteria.range;
      });
    }
    const enc=device.createCommandEncoder();
    enc.copyBufferToBuffer(states[rounds%2],0,read,0,16*n);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    signal?.throwIfAborted();
    const data=new Float32Array(read.getMappedRange());
    const cells=mesh.cells.map((a,i)=>({...a,u:[data[4*i],0,0],p:data[4*i+1]+c.pressurePa}));
    const faces=mesh.faces.map(f=>({...f,massFlux:f.normal[0]*data[4*f.owner+3]}));
    read.unmap();
    const audit=diagnostics({cells,faces},c);
    converged&&=audit.imbalance!=null&&audit.imbalance<=criteria.imbalance&&
      ['Cd','Cl'].every(k=>Math.abs(audit.loads[k]-history.at(-1)[k])<=1e-4);
    audit.loads.provisional=!converged;
    return {cells,faces,history,criteria,conditions:c,meshId:mesh.meshId,geometryId:mesh.geometryId,model:'laminar',
      ...audit,numericalStatus:converged?'pass':'fail',bulkMs:cells.reduce((s,a)=>s+a.u[0],0)/n,
      execution:{backend:'resident-channel',rounds,totalMs:performance.now()-start,submitToMapMs,gpuTimeMs:null,
        uploadBytes:params.byteLength,downloadBytes:16*(n+rounds),gpu:['momentum','flux','loads','residual'],
        cpu:['finalAudit'],pressure:'fully-developed-linear'}};
  }finally{for(const b of buffers)b.destroy();}
}
