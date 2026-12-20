// 묶음마다 승인본을 보관하고 모든 하위 기록을 한 번에 검사한 후에만 공개한다.
import {acceptedIndex} from './resume.js';
import {disk} from '../emitter.js';
import {verifyCommit,auditSegments,commitRow,decodeBatch,inletState,sameBatch} from './batch.js';

export function stepPlan(list,reuse,max,adaptive,linked=true){
  const stages=['selectDt','predict'];
  for(let j=0;j<=max;j++){
    if(!j||!reuse){
      if(j)stages.push('clearGrid');
      if(list&&reuse&&linked)stages.push('countCells','candidates');
      else{
        stages.push('countCells','scan','scatter');
        if(list)stages.push('candidates');
        stages.push('markList');
      }
    }
    stages.push('density');
    if(adaptive)stages.push('decide');
    stages.push(j<max?'correct':'velocity');
  }
  stages.push('finish');
  return stages;
}

export function createSubmit({s,device,points,buffer,staging,stats,uniform,groups,pipelines,
  oldPosition,statsBytes,profile,valid,uniforms,accept,getRead}){
  const q=device.queue,bytes=s.capacity*64,spots=disk(s.d);
  const stride=s.cups.some(c=>c.shape)?statsBytes:512;
  const shadow=buffer(bytes),summary=staging(32*stride);
  const indirect=s.indirect?buffer(12,GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_DST):null;
  const controls=new Uint32Array(128+2*spots.length);
  const plans=new Map();
  function commands(list,reuse,max,adaptive,linked){
    const key=[list,reuse,max,adaptive,linked].join('/');
    if(!plans.has(key)){
      const stages=stepPlan(list,reuse,max,adaptive,linked);
      if(s.stableCells&&!linked){
        for(let j=stages.length-1;j>=0;j--)if(stages[j]==='scatter')stages.splice(j+1,0,'sortCells');
      }
      plans.set(key,stages.map(name=>({
        name,pipeline:pipelines[name],reverse:name==='selectDt',
        flip:['predict','correct','velocity','finish'].includes(name),
        count:name==='sortCells'?Math.ceil(s.capacity*2/64):name==='clearGrid'?Math.ceil((s.capacity*2+1)/256):
          ['selectDt','scan','markList','decide'].includes(name)?1:0,
      })));
    }
    return plans.get(key);
  }
  const auditStride=bytes+s.capacity*16;
  let trajectory;
  const certification=['audit','audit6'].includes(s.validation);
  let lastId=0;
  return async function runBatch(key,current,limit=4166){
    valid();
    const {size,budgetUs}=key;
    const audit=certification||key.probing?(trajectory??=staging(auditStride*32)):null;
    if(!Number.isInteger(size)||size<1||size>32||budgetUs<1||lastId>=key.batchId||!sameBatch(key,current()))
      throw RangeError('GPU 묶음 요청 불일치');
    lastId=key.batchId;
    if(summary.mapState!=='unmapped'||audit&&audit.mapState!=='unmapped')throw Error('GPU 승인 버퍼 사용 중');
    const t0=performance.now(),initial=getRead(),population=s.n;
    const activeBytes=population*64;
    let read=initial;
    const enc=device.createCommandEncoder(),trace=profile.trace(population);
    const control=inletState(s,budgetUs,spots,limit,controls);
    // 일반적인 경우는 한 번 구축한 목록과 4회 보정으로 끝난다.
    // 변위나 잔차가 상한을 넘으면 승인본에서 전체 검사를 다시 실행한다.
    const reuse=s.useList!==false&&!key.rebuild;
    const linked=reuse&&!s.stableCells&&s.linkedGrid!==false;
    const max=key.extend||4;
    control[73]=Number(reuse);control[74]=max;
    control[76]=Number(linked);
    control[77]=Number(stride===512);
    control[79]=Number(reuse&&s.reuseSteps!==false&&s.adaptive!==false);
    q.writeBuffer(stats,0,control);
    q.writeBuffer(uniform,0,uniforms(0,true));
    if(activeBytes)enc.copyBufferToBuffer(points[initial],0,shadow,0,activeBytes);
    const width=Math.ceil(Math.min(s.capacity,s.n+8*size)/64);
    const stages=commands(s.useList!==false,reuse,max,s.adaptive!==false,linked);
    for(let k=0;k<size;k++){
      if(stride>512)enc.clearBuffer(stats,1040*4,64*4);
      let pass;
      let bound;
      for(const {name,pipeline,reverse,flip,count} of stages){
        pass??=trace.pass(enc,name);
        pass.setPipeline(pipeline);
        const next=groups[reverse?1-read:read];
        if(next!==bound){pass.setBindGroup(0,next);bound=next;}
        if(indirect&&!count)pass.dispatchWorkgroupsIndirect(indirect,0);
        else pass.dispatchWorkgroups(count||width);
        if(flip)read=1-read;
        const args=indirect&&name==='selectDt';
        if(s.profile||args){pass.end();pass=null;bound=null;}
        if(args)enc.copyBufferToBuffer(stats,80*4,indirect,0,12);
      }
      pass?.end();
      enc.copyBufferToBuffer(stats,0,summary,k*stride,stride);
      if(audit){
        enc.copyBufferToBuffer(oldPosition,0,audit,k*auditStride,s.capacity*16);
        enc.copyBufferToBuffer(points[read],0,audit,k*auditStride+s.capacity*16,bytes);
      }
    }
    trace.resolve(enc);
    const submit=performance.now();
    q.submit([enc.finish()]);trace.read();
    let mapped;
    try{
      await Promise.all([summary.mapAsync(GPUMapMode.READ,0,size*stride),audit?.mapAsync(GPUMapMode.READ,0,size*auditStride)]);
      mapped=performance.now();
      valid();
      if(!sameBatch(key,current()))throw Error('취소된 GPU 묶음');
      const {rows,used}=decodeBatch(summary.getMappedRange(0,size*stride),stride,size,s,budgetUs);
      verifyCommit(key,current(),rows.length);
      if(audit){
        const check=auditSegments(rows,audit.getMappedRange(0,size*auditStride),auditStride,s);
        s.checkedLeaks=(s.checkedLeaks||0)+check.leaks;s.level=check.level;
        s.auditedSteps=(s.auditedSteps||0)+rows.length;
      }
      if(s.profile)for(const {w} of rows)profile.add({rebuilds:w[39],iterations:s.adaptive===false?4:w[37]});
      if(s.lossBoundary==='checked'&&s.pour&&s.created>=12)throw Error('검사 직후 손실 주입');
      const journal=rows.map(row=>commitRow(s,row));
      // 예산이 먼저 소진되면 이후의 빈 디스패치는 위치 버퍼를 쓰지 않는다.
      accept(acceptedIndex(initial,rows.length),rows,journal);
      s.batchPeak=Math.max(...rows.map(row=>row.f[9]));
      const cost={fixed:submit-t0+performance.now()-mapped,variable:mapped-submit,count:rows.length};
      return {journal,dt:used/1e6,remainingS:(budgetUs-used)/1e6,cost};
    }catch(e){
      const rollback=device.createCommandEncoder();
      if(activeBytes)rollback.copyBufferToBuffer(shadow,0,points[initial],0,activeBytes);
      q.submit([rollback.finish()]);
      throw e;
    }finally{
      summary.unmap();audit?.unmap();
      if(mapped)profile.add({encode:submit-t0,wait:mapped-submit,inspect:performance.now()-mapped},population);
    }
  };
}
