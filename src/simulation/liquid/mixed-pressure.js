// CPU 벽 검사를 통과한 이웃을 양방향으로 묶고 GPU 압력과 속도 보정 결과를 검사한다.
export function packMixed(levels,groups,dt,smooth){
  const [coarse,fine]=levels,n=coarse.n+fine.n;
  const data=new Float32Array(n*16),words=new Uint32Array(data.buffer);
  const offset=a=>a===coarse?0:coarse.n;
  const counts=new Uint32Array(n);
  for(const [a,b,list] of groups){
    const p=offset(a),q=offset(b);
    for(let k=0;k<list.count;k++){counts[p+list.a[k]]++;counts[q+list.b[k]]++;}
  }
  let cursor=0;
  for(const a of levels)for(let i=0;i<a.n;i++){
    const j=offset(a)+i,t=j*16;
    data[t]=a.x[i];data[t+1]=a.y[i];data[t+2]=a.z[i];data[t+3]=a.units;
    data[t+4]=a.nx[i];data[t+5]=a.ny[i];data[t+6]=a.nz[i];data[t+7]=a.solid[i];
    words[t+8]=cursor;
    cursor+=counts[j];words[t+9]=cursor;
    counts[j]=words[t+8];
    words[t+10]=a.marked?.[i]??0;words[t+11]=a.id[i];
    data[t+12]=(a.x[i]-a.oldX[i])/dt;
    data[t+13]=(a.y[i]-a.oldY[i])/dt;
    data[t+14]=(a.z[i]-a.oldZ[i])/dt;
    data[t+15]=smooth;
  }
  const edges=new Uint32Array(Math.max(cursor,1));
  for(const [a,b,list] of groups){
    const p=offset(a),q=offset(b);
    for(let k=0;k<list.count;k++){
      const i=p+list.a[k],j=q+list.b[k];
      edges[counts[i]++]=j;edges[counts[j]++]=i;
    }
  }
  return {n,data,edges};
}

export async function pressureKernel(device){
  const source=await fetch(new URL('./gpu/mixed-pbf.wgsl',import.meta.url));
  if(!source.ok)throw Error('혼합 셰이더 읽기 실패');
  const module=device.createShaderModule({code:await source.text()});
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
  if(errors.length)throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'));
  const [density,exchange]=await Promise.all(['density','exchange'].map(entryPoint=>
    device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})));
  const buffers=[];
  function reserve(i,size,usage){
    if(!buffers[i]||buffers[i].size<size){
      buffers[i]?.destroy();
      const next=Math.max(size,Math.min(device.limits.maxBufferSize,2**Math.ceil(Math.log2(size))));
      buffers[i]=device.createBuffer({size:next,usage});
    }
    return {binding:i,resource:{buffer:buffers[i],size}};
  }
  return async(levels,groups,dt,smooth)=>{
    const {n,data,edges}=packMixed(levels,groups,dt,smooth);
    if(!n)return 0;
    const u=GPUBufferUsage;
    const bindings=[
      reserve(0,data.byteLength,u.STORAGE|u.COPY_DST),
      reserve(1,edges.byteLength,u.STORAGE|u.COPY_DST),
      reserve(2,n*8,u.STORAGE),
      reserve(3,n*32,u.STORAGE|u.COPY_SRC),
    ];
    const read=reserve(4,n*32,u.MAP_READ|u.COPY_DST).resource.buffer;
    device.queue.writeBuffer(buffers[0],0,data);
    device.queue.writeBuffer(buffers[1],0,edges);
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
    for(const pipeline of [density,exchange]){
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:pipeline===density?bindings.slice(0,3):bindings}));
      pass.dispatchWorkgroups(Math.ceil(n/64));
    }
    pass.end();
    encoder.copyBufferToBuffer(buffers[3],0,read,0,n*32);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ,0,n*32);
    try{
      const buffer=read.getMappedRange(0,n*32),values=new Float32Array(buffer),ids=new Uint32Array(buffer);
      let peak=0,t=0;
      for(const a of levels)for(let i=0;i<a.n;i++,t+=8){
        if(ids[t+7]!==a.id[i]||!(values[t+3]>0))throw Error('혼합 GPU 압력 ID·밀도 불일치');
        for(let j=t;j<t+7;j++)if(!Number.isFinite(values[j]))throw Error('혼합 GPU 보정 오류');
        peak=Math.max(peak,values[t+3]-1);
      }
      t=0;
      for(const a of levels)for(let i=0;i<a.n;i++,t+=8){
        a.rho[i]=values[t+3];a.dx[i]=values[t];a.dy[i]=values[t+1];a.dz[i]=values[t+2];
        a.gx[i]=values[t+4];a.gy[i]=values[t+5];a.gz[i]=values[t+6];
      }
      return peak;
    }finally{read.unmap();}
  };
}
