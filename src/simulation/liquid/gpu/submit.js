// 묶음마다 승인본을 보관하고 모든 하위 기록을 한 번에 검사한 후에만 공개한다.
import {acceptedIndex,readSlots} from './resume.js';
import {phaseOf} from './profile.js';
import {verifySweep} from '../cup-sweep.js';
import {disk} from '../emitter.js';
import {timedPBF} from '../particles.js';
import {motionWindow} from '../motion.js';
import {restoreBoundary,verifyCommit,auditSegments,commitRow,decodeBatch,inletState,sameBatch} from './batch.js';

export function stepPlan(list,reuse,max,adaptive,linked=true,minimum=0){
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
    // 최소 반복 전에도 위치와 밀도는 계산한다. 아직 종료할 수 없는 전역 축약만 생략한다.
    stages.push(j<minimum?'warmDensity':'density');
    if(adaptive&&j>=minimum)stages.push('decide');
    stages.push(j<minimum-1?'warmCorrect':j<max?'correct':'velocity');
  }
  stages.push('finish');
  return stages;
}

// 노즐이 막히면 최소 보정 횟수가 1로 낮아질 수 있다. 이동 벽은 항상 2회다.
export function requiredPasses(s,linked,moving){
  if(!s.specialBatch||s.adaptive===false||!linked)return 0;
  return moving?2:1;
}
export function supportsParallelRows(s){
  if(s.parallelPBF===false||!timedPBF(s))return false;
  return s.d===.004&&!s.cups.some(c=>c.shape)||
    s.specialBatch===true&&(s.d===.0025||s.d===.002);
}
// 한 작업 그룹은 네 입자의 각 27개 셀을 나눠 처리한다.
export function rowDispatch(s,size,linked,pipelines){
  if(!pipelines?.parallelRows||!pipelines.parallelDensity||!pipelines.parallelCorrect||!supportsParallelRows(s))return 0;
  // 후반부의 높은 점유율에서는 기존 1입자 1레인 경로가 더 빠르다.
  const upper=s.n+size*8;
  // 같은 장치의 직전 승인 묶음에서 긴 후보 행을 확인했을 때만 큰 병렬 작업을 시험한다.
  const limit=s.adaptiveRows&&s.rowPeak>=48?19200+256:s.specialBatch&&s.d<=.0025&&!(s.rowPeak<24)?8192:2048;
  if(!linked||upper>limit||s.reuseSteps===false||s.adaptive===false||
      s.indirect||s.stableCells||s.partialRows||s.cacheVisits===false)return 0;
  return Math.ceil(Math.min(s.capacity,s.n+size*8)/4);
}

export function parallelStage(name,groups){
  if(groups){
    if(name==='candidates')return ['parallelRows',groups];
    if(name==='warmDensity')return ['parallelWarmDensity',Math.ceil(groups/4)];
    if(name==='density')return ['parallelDensity',Math.ceil(groups/4)];
    if(name==='correct')return ['parallelCorrect',Math.ceil(groups/4)];
  }
  return null;
}
// 특수 용기도 스텝별 128단어 승인 헤더만 공통이다. 노즐 탐색용 임시 배열은 GPU에 둔다.
export function readbackLayout(special,reserve){
  if(!Number.isInteger(reserve)||reserve<0||reserve>1024)throw RangeError('GPU 사건 예약 오류');
  return special?{stride:768+32*reserve,reserve}:{stride:512,reserve:0};
}
export function readbackEvents(rows,{stride,reserve}){
  let peak=0;
  for(const {w} of rows){
    if(w.byteLength!==stride||w[14]>1024)throw RangeError('GPU 사건 기록 길이 오류');
    peak=Math.max(peak,w[14]);
  }
  if(peak>reserve)throw Object.assign(Error('GPU 사건 예약 부족'),{reserve:Math.min(1024,Math.max(8,peak*2))});
  return peak;
}
export function createSubmit({s,midpoint,device,points,buffer,staging,stats,uniform,groups,pipelines,
  oldPosition,statsBytes,profile,valid,uniforms,accept,getRead}){
  const q=device.queue,bytes=s.capacity*64,spots=disk(s.d);
  const special=s.cups.some(c=>c.shape),maxBytes=special?statsBytes:512;
  let reserve=0;
  const shadow=buffer(bytes),summaries=readSlots([staging(32*maxBytes),staging(32*maxBytes)]);
  const indirect=s.indirect?buffer(12,GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_DST):null;
  const controls=new Uint32Array(128+2*spots.length);
  const plans=new Map();
  function commands(list,reuse,max,adaptive,linked,minimum){
    const key=[list,reuse,max,adaptive,linked,minimum].join('/');
    if(!plans.has(key)){
      const stages=stepPlan(list,reuse,max,adaptive,linked,minimum);
      stages.push('certify');
      if(s.stableCells&&!linked){
        for(let j=stages.length-1;j>=0;j--)if(stages[j]==='scatter')stages.splice(j+1,0,'sortCells');
      }
      plans.set(key,stages.map(name=>({
        name,pipeline:pipelines[name],reverse:name==='selectDt',
        flip:['predict','correct','warmCorrect','velocity','finish'].includes(name),
        count:name==='sortCells'?Math.ceil(s.capacity*2/64):name==='clearGrid'?Math.ceil((s.capacity*2+1)/256):
          ['selectDt','scan','markList','decide','certify'].includes(name)?1:0,
      })));
    }
    return plans.get(key);
  }
  // 측정 구간에는 스텝당 최대 8개만 태어난다. 검증 실행은 원래의 전 용량을 유지한다.
  let trajectory,motionUniform;
  const certification=['audit','audit6','sweep'].includes(s.validation);
  let lastId=0,pending=false;
  const prepared=new Set();
  return async function runBatch(key,current,limit=4166){
    valid();
    const {size,budgetUs}=key;
    const audit=certification||key.probing;
    if(pending)throw Error('직전 GPU 묶음 승인 대기 중');
    if(!Number.isInteger(size)||size<1||size>32||budgetUs<1||lastId>=key.batchId||!sameBatch(key,current()))
      throw RangeError('GPU 묶음 요청 불일치');
    lastId=key.batchId;
    const auditedCount=s.specialBatch&&key.probing&&!certification?
      Math.min(s.capacity,Math.max(1,s.n+size*8)):s.capacity;
    const auditStride=auditedCount*80;
    if(audit&&(!trajectory||trajectory.size<size*auditStride)){
      const bytes=Math.min(s.capacity,2**Math.ceil(Math.log2(auditedCount)))*80*32;
      if(bytes>device.limits.maxBufferSize)throw Error('GPU 검증 버퍼 한도 초과');
      trajectory?.destroy();
      trajectory=staging(bytes);
    }
    const slot=summaries.take();
    if(!slot)throw Error('승인 슬롯 포화');
    const trace=profile.trace(s.n,true);
    const begin=performance.now();
    const row={phase:phaseOf(s),n:s.n,requested:key.requested??size,cap:key.cap??size,submitted:size};
    pending=true;
    try{
      const result=await execute(key,current,limit,slot,audit?trajectory:null,trace,auditedCount,auditStride,row);
      row.accepted=result.journal.length;row.us=Math.round(result.dt*1e6);
      return result;
    }catch(e){
      row.rejected=e.message;
      throw e;
    }finally{
      pending=false;
      row.elapsed=performance.now()-begin;
      profile.recordAttempt(key,row);
      trace.cancel();
      slot.cancel();
      if(audit)trajectory.unmap();
    }
  };
  async function execute(key,current,limit,slot,audit,trace,auditedCount,auditStride,row){
    const {size,budgetUs,motion}=key;
    const saved=midpoint&&s.midpoint&&!audit&&size>=4&&!key.extend&&!key.rebuild?
      {key,plan:s.action?.planId,count:Math.floor(size/2)}:null;
    const layout=readbackLayout(special,s.fullEvents?1024:reserve);
    const {stride}=layout;
    const summary=slot.buffer;
    if(summary.mapState!=='unmapped'||audit&&audit.mapState!=='unmapped')throw Error('GPU 승인 버퍼 사용 중');
    const t0=performance.now(),initial=getRead(),population=s.n;
    const activeBytes=population*64;
    let read=initial;
    const enc=device.createCommandEncoder();
    const control=inletState(s,budgetUs,spots,limit,controls);
    // 일반적인 경우는 한 번 구축한 목록과 4회 보정으로 끝난다.
    // 변위나 잔차가 상한을 넘으면 승인본에서 전체 검사를 다시 실행한다.
    const reuse=s.useList!==false&&!key.rebuild;
    const linked=reuse&&!s.stableCells&&s.linkedGrid!==false;
    const max=key.extend||4;
    const rowsPerPass=rowDispatch(s,size,linked&&!motion,pipelines);
    const minimum=requiredPasses(s,linked,!!motion);
    control[99]=minimum;
    const sparse=linked&&!motion&&!rowsPerPass&&s.reuseSteps!==false&&s.adaptive!==false&&
      s.partialRows===true;
    control[92]=Number(sparse);
    control[97]=Number(!!motion);
    control[93]=Number(!!s.profile&&s.capacity<65536);
    control[73]=Number(reuse);control[74]=max;
    control[76]=Number(linked);
    control[77]=Number(stride===512);
    control[79]=Number(!motion&&reuse&&s.reuseSteps!==false&&s.adaptive!==false);
    q.writeBuffer(stats,0,control);
    if(motion){
      motionUniform??=buffer(16*288);
      const data=new Float32Array(size*72);
      motion.frames.forEach((cups,i)=>data.set(uniforms(0,true,cups,i?motion.frames[i-1]:s.cups),i*72));
      q.writeBuffer(motionUniform,0,data);
    }else q.writeBuffer(uniform,0,uniforms(0,true));
    if(activeBytes)enc.copyBufferToBuffer(points[initial],0,shadow,0,activeBytes);
    const width=Math.ceil(Math.min(s.capacity,s.n+8*size)/64);
    const stages=commands(s.useList!==false,reuse,max,s.adaptive!==false,linked,minimum);
    for(let k=0;k<size;k++){
      if(motion)enc.copyBufferToBuffer(motionUniform,k*288,uniform,0,288);
      if(sparse){
        enc.clearBuffer(stats,100*4,4);
        enc.clearBuffer(stats,640*4,(special?464:400)*4);
      }
      else if(stride>512)enc.clearBuffer(stats,1040*4,64*4);
      let pass;
      let bound;
      for(const {name,pipeline,reverse,flip,count} of stages){
        pass??=trace.pass(enc,s.profile==='kernels'?name:'step');
        const rows=parallelStage(name,rowsPerPass);
        const local=sparse&&(name==='countCells'?'anchorCells':name==='candidates'?'localRows':null);
        pass.setPipeline(local?pipelines[local]:rows?pipelines[rows[0]]:pipeline);
        const next=groups[reverse?1-read:read];
        if(next!==bound){pass.setBindGroup(0,next);bound=next;}
        if(local==='anchorCells'){
          pass.dispatchWorkgroups(width);
          pass.setPipeline(pipelines.compactRows);
        }
        if(indirect&&!count)pass.dispatchWorkgroupsIndirect(indirect,0);
        else pass.dispatchWorkgroups(rows?.[1]||count||width);
        if(flip)read=1-read;
        const args=indirect&&name==='selectDt';
        if(s.profile==='kernels'||args){pass.end();pass=null;bound=null;}
        if(args)enc.copyBufferToBuffer(stats,80*4,indirect,0,12);
      }
      pass?.end();
      if(saved&&k+1===saved.count){
        const bytes=64*Math.min(s.capacity,population+8*saved.count);
        if(bytes)enc.copyBufferToBuffer(points[read],0,midpoint,0,bytes);
      }
      enc.copyBufferToBuffer(stats,0,summary,k*stride,512);
      if(special)enc.copyBufferToBuffer(stats,1040*4,summary,k*stride+512,stride-512);
      if(audit){
        enc.copyBufferToBuffer(oldPosition,0,audit,k*auditStride,auditedCount*16);
        enc.copyBufferToBuffer(points[read],0,audit,k*auditStride+auditedCount*16,auditedCount*64);
      }
    }
    trace.resolve(enc);
    const submit=performance.now();
    row.encode=submit-t0;row.bytes=size*stride;
    q.submit([enc.finish()]);trace.read();
    let mapped;
    try{
      const reading=slot.wait([summary.mapAsync(GPUMapMode.READ,0,size*stride),audit?.mapAsync(GPUMapMode.READ,0,size*auditStride)]);
      // 판독 중에는 명령 배열만 준비한다. 승인 전 공유 위치·복구 버퍼에는 다음 계산을 쓰지 않는다.
      if(!prepared.has(minimum)&&linked&&s.adaptive!==false){
        prepared.add(minimum);
        for(const iterations of [6,8,12,16])commands(true,true,iterations,true,linked,minimum);
      }
      await reading;
      mapped=performance.now();
      row.wait=mapped-submit;
      valid();
      if(!sameBatch(key,current()))throw Error('취소된 GPU 묶음');
      const raw=summary.getMappedRange(0,size*stride);
      let decoded,salvage,next=motion?.next;
      try{decoded=decodeBatch(raw,stride,size,s,budgetUs);}
      catch(e){
        const count=restoreBoundary(saved,current(),s.action?.planId,e);
        if(!count)throw e;
        decoded=decodeBatch(raw,stride,count,s,budgetUs);
        if(decoded.rows.length!==count)throw e;
        if(motion){
          const earlier=motionWindow(s,count*motion.us,motion.us,count);
          if(!earlier||earlier.frames.length!==count||earlier.us!==motion.us||
            JSON.stringify(earlier.frames)!==JSON.stringify(motion.frames.slice(0,count)))throw e;
          next=earlier.next;
        }
        salvage=e.failure;
      }
      const {rows,used}=decoded;
      row.events=rows.reduce((v,r)=>v+r.w[14],0);
      if(special){
        const peak=readbackEvents(rows,layout);
        reserve=peak?Math.min(1024,Math.max(8,peak*2)):Math.floor(reserve/2);
      }
      verifyCommit(key,current(),rows.length);
      if(motion&&((!salvage&&rows.length!==size)||rows.some(({us},i)=>us!==motion.us||
        ((i?rows[i-1].f[8]:s.maxSpeed)+motion.wall)*us>250000*s.d)))
        throw Object.assign(Error('이동 벽 시간 간격 재검사'),{single:true});
      const summaryRow=rows.at(-1).w;
      if(summaryRow[86]!==rows.length||summaryRow[87]||summaryRow[88]!==used)
        throw RangeError('GPU 승인 접두부 대조 실패');
      if(audit){
        if(rows.some(row=>row.n>auditedCount))throw RangeError('검증할 입자 수가 기록 길이를 초과합니다.');
        const check=auditSegments(rows,audit.getMappedRange(0,size*auditStride),auditStride,
          {cups:s.cups,capacity:auditedCount,frames:motion?.frames,d:s.d,guide:s.action?.guide,continuous:s.validation==='sweep'});
        if(s.validation==='sweep')verifySweep(check,rows.reduce((sum,r)=>sum+r.n,0));
        s.checkedLeaks=(s.checkedLeaks||0)+check.leaks;s.level=check.level;
        s.auditedSteps=(s.auditedSteps||0)+rows.length;
      }
      if(s.profile)for(const {w} of rows)profile.add({rebuilds:w[39],iterations:s.adaptive===false?4:w[37],
        interiorPeak:(w[94]>>>16)/1e6,wallPeak:(w[95]>>>16)/1e6,newPeak:(w[96]>>>16)/1e6},population);
      if(s.lossBoundary==='checked'&&s.pour&&s.created>=12)throw Error('검사 직후 손실 주입');
      if(salvage){
        const target=acceptedIndex(initial,rows.length);
        const restore=device.createCommandEncoder();
        const bytes=rows.at(-1).n*64;
        if(bytes)restore.copyBufferToBuffer(midpoint,0,points[target],0,bytes);
        q.submit([restore.finish()]);
        row.salvaged=rows.length;
      }
      const journal=rows.map(row=>commitRow(s,row));
      // 예산이 먼저 소진되면 이후의 빈 디스패치는 위치 버퍼를 쓰지 않는다.
      if(motion)Object.assign(s,next);
      accept(acceptedIndex(initial,rows.length),rows,journal);
      if(summaryRow[98])s.rowPeak=summaryRow[98];
      row.steps=rows;row.sparse=sparse;
      s.batchPeak=Math.max(...rows.map(row=>row.f[9]));
      const cost={fixed:submit-t0+performance.now()-mapped,variable:mapped-submit,count:rows.length};
      return {salvage,journal,dt:used/1e6,remainingS:(budgetUs-used)/1e6,cost};
    }catch(e){
      const start=performance.now(),rollback=device.createCommandEncoder();
      if(e.reserve)reserve=e.reserve;
      if(activeBytes)rollback.copyBufferToBuffer(shadow,0,points[initial],0,activeBytes);
      q.submit([rollback.finish()]);
      row.restore=performance.now()-start;
      throw e;
    }finally{
      if(mapped){
        row.inspect=performance.now()-mapped-(row.restore||0);
        profile.add({encode:row.encode,wait:row.wait,inspect:row.inspect},population);
      }
    }
  }
}
