// 두 거리 격자와 승인 입자를 같은 장치에 유지해 PBF·계측·수면 렌더링에 공유한다.
import {packHistory,unpackHistory,previousStream} from '../classification.js';
import {diagnostic} from '../stability.js';
import {profiler} from './profile.js';
import {cacheInlet} from './batch.js';
import {auditMoving,verifySweep} from '../cup-sweep.js';
import {planNeighbors,inactiveBit} from './neighbors.js';
import {createSubmit,supportsParallelRows} from './submit.js';
import {timedPBF} from '../particles.js';
import stepSource from './step.wgsl?raw';
import localRows from './local-rows.wgsl?raw';
import source from './contacts.wgsl?raw';
import {createDraw} from './draw.js';
import {pointBytes,checkBudget,observeCandidate} from './resume.js';
import {rotation} from '../pose.js';
import {fieldSpec} from './field-cache.js';
import {wallDistance,contains} from '../boundaries.js';
import {local} from '../vessels.js';
import {model} from '../geometry/compile.js';

export function field(device,c,d,cache){
  const {key,step,low,size,analytic}=fieldSpec(c,d);
  // 원통은 반경·높이·바닥 두께로 직접 평가한다. 공통 바인딩에는 빈 텍스처만 둔다.
  if(analytic){
    const texture=device.createTexture({size:[1,1,1],dimension:'3d',format:'rg16float',usage:GPUTextureUsage.TEXTURE_BINDING});
    return {texture,view:texture.createView(),low:[c.R,c.H,c.base],step,size:[1,1,1],zones:new Map(),analytic:true};
  }
  const [w,h,z]=size;
  if(w*h*z>16000000||Math.max(...size)>device.limits.maxTextureDimension3D)throw Error('GPU 벽 거리장 한도 초과');
  const cached=cache?.get(key);
  const {data,zones}=cached||buildField(c,step,low,w,h,z);
  if(data.byteLength!==w*h*z*4)throw Error('거리장 격자 크기 불일치');
  const texture=device.createTexture({size,dimension:'3d',format:'rg16float',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
  device.queue.writeTexture({texture},data,{bytesPerRow:w*4,rowsPerImage:h},size);
  if(!cached)cache?.put(key,{data,zones});
  return {texture,view:texture.createView(),low,step,size,zones,hit:!!cached};
}
function buildField(c,step,low,w,h,z){
  const data=new Float16Array(w*h*z*2);
  const query={...c,x:0,y:0,z:0,a:0,rx:0,ry:0};
  const spec=model(c.type),zones=new Map();
  let index=0;
  for(let k=0;k<z;k++)for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const X=low[0]+i*step,Y=low[1]+j*step,Z=low[2]+k*step;
    const dist=wallDistance(query,X,Y,Z);
    data[index++]=dist;
    const zone=dist>=0&&(spec?spec.region(X*1000,Y*1000,Z*1000):contains(query,X,Y,Z));
    if(zone&&spec&&!zones.has(zone)){
      if(zones.size===32)throw Error('GPU 계측 구역 한도 초과');
      zones.set(zone,zones.size+1);
    }
    data[index++]=zone?1+(zones.get(zone)||0)/256:0;
  }
  return {data,zones};
}

const statsBytes=(1104+8*1024+4)*4;
export async function integrate(s,canvas,onLost,onMesh,study,cache){
  const begin=performance.now();
  const adapter=study?null:await navigator.gpu?.requestAdapter();
  if(!study&&(!adapter||!canvas)||!globalThis.Float16Array)throw Error('WebGPU 상주 미지원');
  const device=study?.device??await adapter.requestDevice({requiredFeatures:
    s.profile&&adapter.features.has('timestamp-query')?['timestamp-query']:[]});
  const profile=profiler(s.profile,device);
  const setup={deviceMs:performance.now()-begin};
  let fault;
  const valid=()=>{if(fault)throw Error(fault);};
  const resources=[];
  if(!study)device.lost.then(e=>{
    fault=e.message||'장치 손실';
    if(e.reason!=='destroyed')onLost?.(fault);
  });
  if(!study)device.onuncapturederror=e=>{fault=e.error.message;onLost?.(fault);};
  try{
    checkBudget(s.capacity,device.limits);
    if(!study)device.pushErrorScope('validation');
    const layout=device.createBindGroupLayout({entries:[
      ...['read-only-storage','storage','storage','storage','storage','storage','uniform']
        .map(type=>({buffer:{type}})),
      {texture:{viewDimension:'3d'}},{texture:{viewDimension:'3d'}},{sampler:{}},{buffer:{type:'read-only-storage'}},{buffer:{type:'storage'}},
    ].map((entry,binding)=>({...entry,binding,visibility:GPUShaderStage.COMPUTE}))});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const mask=s.cacheVisits===false?0:inactiveBit;
    const module=device.createShaderModule({code:`const inactiveBit:u32=${mask}u;\n`+source+'\n'+stepSource+'\n'+localRows});
    const issues=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if(issues.length)throw Error(issues.map(m=>m.lineNum+'행 '+m.message).join(' · '));
    const pipelines={};
    const entries=['selectDt','certify','decide','clearGrid','markList','candidates','predict','countCells','scan','scatter','sortCells','density','correct','velocity','finish'];
    if(supportsParallelRows(s)){
      entries.push('parallelRows','parallelDensity','parallelCorrect');
      if(s.specialBatch)entries.push('parallelWarmDensity');
    }
    if(s.specialBatch)entries.push('warmDensity','warmCorrect');
    if(timedPBF(s)&&s.partialRows)entries.push('anchorCells','compactRows','localRows');
    await Promise.all(entries.map(async entryPoint=>{
      pipelines[entryPoint]=await device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}});
    }));

    setup.pipelineMs=performance.now()-begin-setup.deviceMs;
    const U=GPUBufferUsage,cap=s.capacity,bytes=cap*pointBytes;
    const buffer=(size,usage=U.STORAGE|U.COPY_DST|U.COPY_SRC)=>{
      const b=device.createBuffer({size,usage});
      if(study)resources.push(b);
      return b;
    };
    const staging=bytes=>buffer(bytes,U.MAP_READ|U.COPY_DST);
    const points=[buffer(bytes),buffer(bytes)];
    const grid=buffer((cap*2+1)*4),stats=buffer(statsBytes),uniform=buffer(288,U.UNIFORM|U.COPY_DST);
    const plan=timedPBF(s)?planNeighbors(cap,device.limits):null;
    if(plan&&!plan.listed)s.useList=false;
    const shared=[grid,buffer(plan?.orderBytes??4*cap),buffer(8*cap),stats,uniform];
    function makeMaps(){
      const a=field(device,s.cups[0],s.d,cache);
      const same=fieldSpec(s.cups[0],s.d).key===fieldSpec(s.cups[1],s.d).key;
      return [a,same?a:field(device,s.cups[1],s.d,cache)];
    }
    const fieldStart=performance.now();
    const maps=study?(study.maps??=makeMaps()):makeMaps();
    setup.fieldMs=performance.now()-fieldStart;
    setup.fieldHits=maps.map(m=>m.hit);
    // 0번 레코드는 탈착식 보조 깔때기의 중심·반경·높이다. 실제 단면은 1번부터다.
    const items=new Array(8).fill(0);
    const portBounds=s.cups.map(c=>{
      const start=items.length/8;
      for(const p of model(c.type)?.ports||[]){
        items.push(...p.center.map(x=>x*.001),p.radius*.001,...p.normal,0);
      }
      return [start,items.length/8];
    });
    const ports=buffer(Math.max(32,items.length*4)),oldPosition=buffer(16*cap);
    if(items.length)device.queue.writeBuffer(ports,0,new Float32Array(items));
    const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    const groups=[0,1].map(i=>device.createBindGroup({layout,entries:[
      ...[points[i],points[1-i],...shared].map(buffer=>({buffer})),maps[0].view,maps[1].view,sampler,{buffer:ports},{buffer:oldPosition},
    ].map((resource,binding)=>({resource,binding}))}));
    const sweep=s.validation==='sweep';
    const summary=staging(statsBytes+(sweep?cap*80:0)),recovery=staging(bytes);
    const views=!study&&timedPBF(s)?[buffer(bytes),buffer(bytes)]:points;
    const renderer=study?{}:await createDraw(device,canvas,views,onMesh);
    const error=study?null:await device.popErrorScope();
    if(error)throw Error(error.message);
    let read=0;
    const q=device.queue;
    function upload(start=0,resetPose=false){
      if(resetPose)previous=poses();
      if(start===s.n)return;
      const input=new Float32Array((s.n-start)*16);
      for(let i=start;i<s.n;i++){
        const j=(i-start)*16;
        input.set([s.x[i],s.y[i],s.z[i],s.rho[i],s.u[i],s.v[i],s.w[i],s.inv.origin[i]],j);
        input[j+8]=s.classes[i]?.value||0;
        input[j+10]=packHistory(s.classes[i],s.stream[i],previousStream(s,i)!==false);
        input[j+15]=s.inv.place[i];
      }
      q.writeBuffer(points[read],start*pointBytes,input);
    }
    upload();

    async function readState(){
      if(!s.n)return;
      valid();
      const bytes=s.n*pointBytes;
      const enc=device.createCommandEncoder();
      enc.copyBufferToBuffer(points[read],0,recovery,0,bytes);
      q.submit([enc.finish()]);
      await recovery.mapAsync(GPUMapMode.READ,0,bytes);
      try{
        valid();
        const words=new Float32Array(recovery.getMappedRange(0,bytes));
        s.inletOverflow=false;
        for(let i=0;i<s.n;i++){
          const k=i*16;
          s.x[i]=words[k];s.y[i]=words[k+1];s.z[i]=words[k+2];s.rho[i]=words[k+3];
          s.u[i]=words[k+4];s.v[i]=words[k+5];s.w[i]=words[k+6];s.inv.origin[i]=words[k+7];
          s.classes[i]=unpackHistory(words[k+10]);
          s.inv.place[i]=words[k+15];
          // 복구 첫 단계에서 과거 위치와 현재 위치 사이의 가짜 교차를 만들지 않는다.
          for(let cup=0;cup<s.cups.length;cup++)if(s.cups[cup].shape){
            const id=s.id[i],track=s.inv.tracks[cup].get(id)||{};
            track.point=local(s.cups[cup],s.x[i],s.y[i],s.z[i]).map(x=>x*1000);
            track.time=s.time;
            s.inv.tracks[cup].set(id,track);
          }
        }
      }finally{recovery.unmap();}
    }

    const pose=c=>[c.x,c.y,c.z,0,...rotation(c).toArray()];
    const poses=()=>s.cups.map(pose);
    let guide;
    let previous=poses();
    function uniforms(dt,batch,cups=s.cups,before){
      const g=s.action?.guide;
      if(g&&(!guide||['x','y','z','top','neck','height','stem'].some(k=>g[k]!==guide[k]))){
        guide=g;
        q.writeBuffer(ports,0,new Float32Array([g.x,g.y,g.z,g.top,g.neck,g.height,g.stem,0]));
      }
      const args=[s.n,s.d,dt,s.smooth,s.nozzle,s.height,s.g,batch?(s.useList===false?2:s.rowLayout?3:1):0];
      cups.forEach((c,k)=>{
        const {low,step,size}=maps[k];
        args.push(c.x,c.y,c.z,portBounds[k][0],...rotation(c).toArray(),...low,step,...size,portBounds[k][1],
          c.u||0,c.v||0,c.w||0,s.nozzleZ??0,...(c.spin||[0,0,0]),g?1:0,...(before?pose(before[k]):previous[k]));
      });
      return new Float32Array(args);
    }
    function accept(next,rows,journal){
      read=next;previous=poses();
      if(!s.cups.some(c=>c.shape))return;
      s.inv.zones={};
      maps.forEach((map,k)=>{
        for(const [id,code] of map.zones){
          const count=rows.at(-1).w[128+k*32+code-1];
          if(count)s.inv.zones[(k?'B.':'A.')+id]=count*s.unit;
        }
      });
      const end=s.time;
      s.time-=journal.reduce((sum,r)=>sum+r.dt,0);
      for(const {w,f,us} of rows){
        s.time+=us/1e6;
        for(let j=192;j<192+w[14]*8;j+=8)
          observeCandidate(s,w[j+1],w[j],Array.from(f.subarray(j+2,j+5)),Array.from(f.subarray(j+5,j+8)),us/1e6);
      }
      s.time=end;
    }
    // 단일 스텝과 묶음은 동시에 실행하지 않으므로 같은 보호 버퍼를 재사용한다.
    const safe=timedPBF(s)?buffer(bytes):null;
    const runBatch=timedPBF(s)?createSubmit({s,midpoint:safe,device,points,buffer,staging,stats,uniform,groups,pipelines,
      oldPosition,statsBytes,profile,valid,uniforms,accept,getRead:()=>read}):null;
    async function step(dt,start,iterations=s.iterations,row={},before){
      try{return await attempt(dt,start,iterations,row,before);}
      catch(e){
        if(!e.refine||iterations>=16)throw e;
        row.submitted=(row.submitted||1)+1;
        return step(dt,start,({4:6,6:8,8:12,12:16})[iterations]??16,row,before);
      }
    }
    async function attempt(dt,start,iterations,row,before){
      valid();
      if(!s.n){previous=poses();s.time+=dt;s.step++;return;}
      const startMs=performance.now(),trace=profile.trace();
      upload(start);
      q.writeBuffer(uniform,0,uniforms(dt,false));
      const enc=device.createCommandEncoder(),initial=read;
      if(safe&&iterations===s.iterations)enc.copyBufferToBuffer(points[read],0,safe,0,s.n*pointBytes);
      function dispatch(...names){
        const pass=trace.pass(enc,names.join('+'));
        for(const key of names){
          pass.setPipeline(pipelines[key]);pass.setBindGroup(0,groups[read]);
          pass.dispatchWorkgroups(key==='scan'?1:Math.ceil(s.n/64));
          if(['predict','correct','velocity','finish'].includes(key))read=1-read;
        }
        pass.end();
      }
      enc.clearBuffer(stats);
      dispatch('predict');
      for(let k=0;k<=iterations;k++){
        enc.clearBuffer(grid);
        if(k===iterations-1)enc.clearBuffer(stats,15*4,4);
        dispatch('countCells','scan','scatter','density',k<iterations?'correct':'velocity');
      }
      dispatch('finish');
      enc.copyBufferToBuffer(stats,0,summary,0,statsBytes);
      if(sweep){
        enc.copyBufferToBuffer(oldPosition,0,summary,statsBytes,s.n*16);
        enc.copyBufferToBuffer(points[read],0,summary,statsBytes+s.n*16,s.n*64);
      }
      trace.resolve(enc);
      const submitted=performance.now();
      q.submit([enc.finish()]);trace.read();
      await summary.mapAsync(GPUMapMode.READ,0,statsBytes+(sweep?s.n*80:0));
      const mapped=performance.now();
      try{
        valid();
        const raw=summary.getMappedRange(0,statsBytes+(sweep?s.n*80:0));
        const counts=new Uint32Array(raw),metrics=new Float32Array(raw);
        if(counts[10]===2){
          if(!safe)throw Error('거리장 정밀 검사 필요');
          rollback();
          throw Object.assign(Error('거리장 정밀 검사 필요'),{wallRetry:true});
        }
        const sum=counts[0]+counts[1]+counts[2]+counts[3];
        if(counts[10]||sum!==s.n){
          if(safe)rollback();
          const failure={...diagnostic(counts[9296],s.n,sum),n:s.n,sum,flags:counts[10],us:Math.round(dt*1e6),
            compression:metrics[9],shift:metrics[15],counts:Array.from(counts.slice(0,4))};
          throw Object.assign(RangeError('GPU 수치 검사 실패 · 마지막 승인 표본에서 정지'),{failure,rolledBack:!!safe});
        }
        // 단일 스텝의 마지막 보정량은 노즐 배열(16번 이후)과 분리한다.
        function rollback(){
          read=initial;
          const restore=device.createCommandEncoder();
          restore.copyBufferToBuffer(safe,0,points[read],0,s.n*pointBytes);
          q.submit([restore.finish()]);
        }
        if(safe&&!(metrics[9]<=.02&&metrics[15]<=.05)){
          rollback();
          throw Object.assign(Error('이동 중 GPU 보정 기준 초과 · 직전 승인부터 CPU 재계산'),{refine:true});
        }
        if(counts[14]>1024)throw Error('GPU 단면 통과 후보 한도 초과');
        row.events=counts[14];
        if(sweep){
          if(!before)throw RangeError('단일 스텝의 시작 자세 누락');
          const check=auditMoving([{n:s.n}],raw,s.n*80,
            {cups:before,frames:[s.cups],capacity:s.n,guide:s.action?.guide,d:s.d},statsBytes);
          verifySweep(check,s.n);
          s.auditedSteps=(s.auditedSteps||0)+1;
          s.checkedLeaks=0;s.level=check.level;
        }
        s.step++;s.time=timedPBF(s)?Math.round((s.time+dt)*1e6)/1e6:s.time+dt;
        previous=poses();
        s.inv.zones={};
        maps.forEach((map,k)=>{
          for(const [id,code] of map.zones){
            const count=counts[1040+k*32+code-1];
            if(count)s.inv.zones[(k?'B.':'A.')+id]=count*s.unit;
          }
        });
        for(let j=1104;j<1104+counts[14]*8;j+=8){
          observeCandidate(s,counts[j+1],counts[j],Array.from(metrics.subarray(j+2,j+5)),Array.from(metrics.subarray(j+5,j+8)),dt);
        }
        s.maxSpeed=metrics[8];s.compression=metrics[9];
        s.inv.guideCounts=s.action?.guide?{inside:counts[9297],due:counts[9298],miss:counts[9299]}:null;
        s.inv.counts=Array.from(counts.subarray(0,4));
        s.inv.transfer+=counts[11];s.inv.returned+=counts[12];
        for(let k=0;k<4;k++)for(let j=0;j<counts[4+k];j++)s.inv.events.push([s.time,[-1,-2,1,2][k]]);
        while(s.inv.events.length&&s.inv.events[0][0]<s.time-.25)s.inv.events.shift();
        cacheInlet(s,counts,metrics);
      }finally{
        summary.unmap();
        const timing={encode:submitted-startMs,wait:mapped-submitted,inspect:performance.now()-mapped};
        profile.add(timing);
        for(const [k,v] of Object.entries(timing))row[k]=(row[k]??0)+v;
        row.bytes=(row.bytes??0)+statsBytes;
      }
    }
    return {profile,setup,runBatch,step,readState,upload,camera:renderer.camera,complete:()=>q.onSubmittedWorkDone(),
      draw(slot=0){
        valid();
        if(views===points)return renderer.draw(read,s);
        // 승인 상태를 같은 표시 명령의 첫 연산으로 복사해 별도 제출을 피한다.
        renderer.draw(slot,s,points[read]);
      },
      dispose(){if(study)resources.forEach(b=>b.destroy());else device.destroy();}};
  }catch(e){if(study)resources.forEach(b=>b.destroy());else device.destroy();throw e;}
}
