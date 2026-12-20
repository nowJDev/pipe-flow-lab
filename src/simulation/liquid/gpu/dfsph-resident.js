// 정지 원통 또는 자유 입자군의 DFSPH 계산을 장치에 유지하고 두 보정이 끝난 상태만 승인한다.
import {save,finish} from '../particles.js';
import {kernel} from '../neighbors.js';

const MAX=4096;
const keys=['x','y','z','u','v','w'];
export function eligible(s){
  if(s.sigma||s.volumeMap||s.recordPressure||s.clearance!=null||s.action||s.pour)
    return '상주 DFSPH는 표면장력 0 · 고정 입자군 전용';
  if(!(s.n>=2&&s.n<=MAX&&s.d>0&&Number.isFinite(s.d)))return '상주 DFSPH 입자 수 또는 간격 범위 초과';
  if(!s.cups?.length)return null;
  const [c,...others]=s.cups;
  if(!['glass','tall'].includes(c.type)||c.rimRadius||
    s.cups.some(v=>v.a||v.rx||v.ry||v.omega||v.u||v.v||v.w||v.spin?.some(Boolean))||
    others.some(v=>v.shape||Math.hypot(c.x-v.x,c.z-v.z)<c.R+Math.max(.08,v.R)+2*s.d)||
    Math.abs(c.x)+c.R>.28-s.d||Math.abs(c.z)+c.R>.18-s.d||c.y<0)
    return '정지한 원통형 유리컵 내부만 지원';
  for(let i=0;i<s.n;i++){
    if(s.y[i]<c.y||s.y[i]>=c.y+c.H-.5*s.d||Math.hypot(s.x[i]-c.x,s.z[i]-c.z)>c.R)
      return '정지 원통 밖이거나 입구에 닿은 입자';
  }
  return null;
}

export function assess(a,b,n,limit,flags=0){
  function check(row,tolerance){
    const {count,mean,valid,max}=row;
    if(!(Number.isInteger(count)&&count>=0&&count<=limit&&Number.isInteger(valid)&&valid>0&&valid<=n&&
      Number.isFinite(mean)&&mean>=0&&Number.isFinite(max)&&max>=0))return {...row,ok:false};
    return {count,mean,max,excluded:n-valid,ok:mean<=tolerance};
  }
  const volume=check(a,.001),divergence=check(b,.0001);
  const accepted=volume.ok&&divergence.ok&&!flags;
  return {volume,divergence,flags,densityError:a.mean,divergenceError:b.mean,
    iterations:[a.count,b.count],accepted,failed:!accepted,limit,tolerances:[.001,.0001]};
}

export async function createResidentDF(provider=globalThis.navigator?.gpu){
  const adapter=await provider?.requestAdapter();
  if(!adapter)return;
  const device=await adapter.requestDevice(),B=GPUBufferUsage;
  const buffers=[],pipelines={};
  let lost,cache,busy=false;
  device.lost.then(()=>lost='장치 손실');
  device.onuncapturederror=e=>lost=e.error.message;
  function clear(){
    cache=null;
    for(const buffer of buffers.splice(0))buffer.destroy();
  }
  function dispose(){clear();device.destroy();}
  try{
    const code=(await import('./dfsph.wgsl?raw')).default+'\n'+(await import('./dfsph-resident.wgsl?raw')).default;
    const module=device.createShaderModule({code});
    const layout=device.createBindGroupLayout({entries:Array.from({length:9},(_,binding)=>({
      binding,visibility:GPUShaderStage.COMPUTE,buffer:{type:[5,8].includes(binding)?'uniform':'storage'}
    }))});
    const descriptor=device.createPipelineLayout({bindGroupLayouts:[layout]});
    await Promise.all(['initialize','rebuild','forces','predict','reduce','correct','advect','finishGeometry']
      .map(async entryPoint=>pipelines[entryPoint]=await device.createComputePipelineAsync({
        layout:descriptor,compute:{module,entryPoint}
      })));
    function alloc(size,usage){
      if(size>device.limits.maxBufferSize||size>device.limits.maxStorageBufferBindingSize)
        throw Error('상주 DFSPH 장치 한도');
      const buffer=device.createBuffer({size,usage});
      buffers.push(buffer);
      return buffer;
    }
    function allocate(n){
      clear();
      const storage=size=>alloc(size,B.STORAGE|B.COPY_DST|B.COPY_SRC);
      const uniform=size=>alloc(size,B.UNIFORM|B.COPY_DST);
      const rows=storage(48*n),edges=storage(96*16*n),vel=storage(16*n),rates=storage(8*n);
      const pos=storage(16*n),flags=storage(4),params=uniform(48);
      const staging=alloc(32*n+44,B.MAP_READ|B.COPY_DST);
      const stages=[.001,.0001].map(tolerance=>{
        const stats=storage(20),info=uniform(16);
        const group=device.createBindGroup({layout,entries:[rows,edges,vel,rates,stats,info,pos,flags,params]
          .map((buffer,binding)=>({binding,resource:{buffer}}))});
        return {stats,info,tolerance,group};
      });
      cache={n,pos,vel,flags,params,staging,stages,ids:new Uint32Array(n),packed:new Float32Array(n*8)};
      return cache;
    }

    async function solveStep(s,dt){
      const reason=eligible(s);
      if(reason||lost||busy)throw Error(reason||lost||'DFSPH 실행 중');
      const {n,d,g,limit=50,step}=s;
      const viscosity=s.material?s.material.mu/s.material.density:1e-6;
      if(!(dt>0&&viscosity>=0&&Number.isFinite(dt+g+viscosity)&&Number.isInteger(limit)&&limit>=2&&limit<=256))
        throw RangeError('DFSPH 시간·물성·반복 범위 오류');
      const work=cache?.n===n?cache:allocate(n);
      const {pos,vel,flags,params,staging,stages,ids,packed}=work;
      const cup=s.cups?.[0];
      let reuse=work.state===s&&work.step===step;
      for(let i=0;i<n;i++){
        if(!s.id[i]||ids[i]!==s.id[i])reuse=false;
        ids[i]=s.id[i];
        for(let j=0;j<6;j++){
          const slot=4*i+(j<3?j:4*n+j-3),v=s[keys[j]][i];
          if(!Number.isFinite(v))throw Error('DFSPH 비유한 입력');
          if(packed[slot]!==v)reuse=false;
          packed[slot]=v;
        }
      }
      busy=true;
      work.state=null;
      try{
        if(!reuse){
          device.queue.writeBuffer(pos,0,packed.subarray(0,n*4));
          device.queue.writeBuffer(vel,0,packed.subarray(n*4));
        }
        const config=new Float32Array([cup?.x??0,cup?.y??0,cup?.z??0,cup?.R??0,cup?.H??0,d,dt,g,viscosity,kernel,0,0]);
        device.queue.writeBuffer(params,0,config);
        const encoder=device.createCommandEncoder();
        encoder.clearBuffer(flags);
        for(const stage of stages){
          const args=new Float32Array([0,0,dt/d,stage.tolerance]);
          new Uint32Array(args.buffer).set([n,limit]);
          device.queue.writeBuffer(stage.info,0,args);
          encoder.clearBuffer(stage.stats);
        }
        const pass=encoder.beginComputePass();
        const dispatch=name=>{
          pass.setPipeline(pipelines[name]);
          pass.dispatchWorkgroups(name==='reduce'?1:Math.ceil(n/128));
        };
        for(const [index,stage] of stages.entries()){
          pass.setBindGroup(0,stage.group);
          dispatch(index?'advect':'initialize');
          dispatch('rebuild');
          dispatch(index?'finishGeometry':'forces');
          for(let i=0;i<=limit;i++){dispatch('predict');dispatch('reduce');dispatch('correct');}
        }
        pass.end();
        encoder.copyBufferToBuffer(pos,0,staging,0,16*n);
        encoder.copyBufferToBuffer(vel,0,staging,16*n,16*n);
        for(let i=0;i<2;i++)encoder.copyBufferToBuffer(stages[i].stats,0,staging,32*n+i*20,20);
        encoder.copyBufferToBuffer(flags,0,staging,32*n+40,4);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        const raw=staging.getMappedRange();
        const data=new Float32Array(raw),bits=new Uint32Array(raw).at(-1);
        const stats=offset=>{
          const [count,mean,max,valid,stop]=data.subarray(offset,offset+5);
          if(stop!==1)throw Error('상주 DFSPH 보정 미완료');
          return {count,mean,max,valid};
        };
        const result=assess(stats(8*n),stats(8*n+5),n,limit,bits);
        if(lost||s.n!==n||step!==s.step||ids.some((id,i)=>s.id[i]!==id)||!data.subarray(0,8*n).every(Number.isFinite))
          throw Error(lost||'DFSPH 승인 시점 또는 수치 오류');
        if(bits)throw Error('상주 DFSPH 경계·이웃·분모 진단 '+bits);
        s.df={...result,resident:true,reused:reuse,dt};
        if(!result.accepted)return s.df;
        packed.set(data.subarray(0,8*n));
        save(s);
        for(let i=0;i<n;i++){
          s.x[i]=packed[4*i];s.y[i]=packed[4*i+1];s.z[i]=packed[4*i+2];s.rho[i]=packed[4*i+3];
          s.u[i]=packed[4*n+4*i];s.v[i]=packed[4*n+4*i+1];s.w[i]=packed[4*n+4*i+2];
        }
        finish(s,dt);
        work.state=s;work.step=s.step;
        return s.df;
      }finally{
        if(staging.mapState==='mapped')staging.unmap();
        busy=false;
      }
    }
    return {solveStep,step:solveStep,dispose};
  }catch(e){dispose();throw e;}
}
