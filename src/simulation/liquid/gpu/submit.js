// 묶음마다 승인본을 보관하고 모든 하위 기록을 한 번에 검사한 후에만 공개한다.
import {acceptedIndex} from './resume.js';
import {disk} from '../emitter.js';
import {auditSegments,commitRow,decodeBatch,inletState,sameBatch} from './batch.js';

export function createSubmit({s,device,points,buffer,staging,grid,stats,uniform,groups,pipelines,
  oldPosition,statsBytes,profile,valid,uniforms,accept,getRead}){
  const q=device.queue,bytes=s.capacity*64,spots=disk(s.d);
  const stride=s.cups.some(c=>c.shape)?statsBytes:512;
  const shadow=buffer(bytes),summary=staging(32*stride);
  const indirect=buffer(12,GPUBufferUsage.COPY_DST|GPUBufferUsage.INDIRECT);
  const auditStride=bytes+s.capacity*16;
  const audit=s.validation==='audit'?staging(auditStride*32):null;
  let lastId=0;
  return async function runBatch(key,current,limit=4166){
    valid();
    const {size,budgetUs}=key;
    if(!Number.isInteger(size)||size<1||size>32||budgetUs<1||lastId>=key.batchId||!sameBatch(key,current()))
      throw RangeError('GPU 묶음 요청 불일치');
    lastId=key.batchId;
    const t0=performance.now(),initial=getRead();
    let read=initial;
    const enc=device.createCommandEncoder(),trace=profile.trace();
    const control=inletState(s,budgetUs,spots,limit);
    // 일반적인 경우는 한 번 구축한 목록과 4회 보정으로 끝난다.
    // 변위나 잔차가 상한을 넘으면 승인본에서 전체 검사를 다시 실행한다.
    const reuse=s.useList!==false&&!key.rebuild;
    const max=key.extend?6:4;
    control[73]=Number(reuse);control[74]=max;
    q.writeBuffer(stats,0,control);
    q.writeBuffer(uniform,0,uniforms(0,true));
    enc.copyBufferToBuffer(points[initial],0,shadow,0,bytes);
    const width=Math.ceil(Math.min(s.capacity,s.n+8*size)/64);
    function dispatch(...names){
      let pass;
      for(const name of names){
        pass??=trace.pass(enc,name);
        pass.setPipeline(pipelines[name]);
        pass.setBindGroup(0,groups[name==='selectDt'?1-read:read]);
        if(name==='clearGrid')pass.dispatchWorkgroups(Math.ceil((s.capacity*2+1)/256));
        else if(['selectDt','scan','markList','decide'].includes(name))pass.dispatchWorkgroups(1);
        else if(name==='predict')pass.dispatchWorkgroupsIndirect(indirect,0);
        else pass.dispatchWorkgroups(width);
        if(['predict','correct','velocity','finish'].includes(name))read=1-read;
        if(s.profile){pass.end();pass=null;}
      }
      pass?.end();
    }
    for(let k=0;k<size;k++){
      if(stride>512)enc.clearBuffer(stats,1040*4,64*4);
      dispatch('selectDt');
      enc.copyBufferToBuffer(stats,32*4,indirect,0,12);
      enc.clearBuffer(grid);
      const stages=['predict'];
      for(let j=0;j<=max;j++){
        if(!j||!reuse){
          if(j)stages.push('clearGrid');
          stages.push('countCells','scan','scatter');
          if(s.useList!==false)stages.push('candidates');
          stages.push('markList');
        }
        stages.push('density');
        if(s.adaptive!==false)stages.push('decide');
        stages.push(j<max?'correct':'velocity');
      }
      dispatch(...stages,'finish');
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
      if(audit){
        const check=auditSegments(rows,audit.getMappedRange(0,size*auditStride),auditStride,s);
        s.checkedLeaks=(s.checkedLeaks||0)+check.leaks;s.level=check.level;
      }
      if(s.profile)for(const {w} of rows)profile.add({rebuilds:w[39],iterations:s.adaptive===false?4:w[37]});
      const journal=rows.map(row=>commitRow(s,row));
      // 예산이 먼저 소진되면 이후의 빈 디스패치는 위치 버퍼를 쓰지 않는다.
      accept(acceptedIndex(initial,rows.length),rows,journal);
      s.batchPeak=Math.max(...rows.map(row=>row.f[9]));
      return {journal,dt:used/1e6,remainingS:(budgetUs-used)/1e6};
    }catch(e){
      const rollback=device.createCommandEncoder();
      rollback.copyBufferToBuffer(shadow,0,points[initial],0,bytes);
      q.submit([rollback.finish()]);
      throw e;
    }finally{
      summary.unmap();audit?.unmap();
      if(mapped)profile.add({encode:submit-t0,wait:mapped-submit,inspect:performance.now()-mapped});
    }
  };
}
