// 호스트 경과 시간과 선택적 GPU 패스 시간을 독립적인 표본으로 기록한다.
export const stamp=()=>performance.timeOrigin+performance.now();
export function phaseOf(s){
  if(s.pour)return 'supply';
  if(!s.action)return 'settle';
  const a=s.action;
  if(a.home===null&&a.hold!=null)return 'return';
  return Math.abs(a.points[0]?.a||0)>.1?'tilt':'move';
}
// 같은 작업·장치 세대의 승인 스냅숏끼리만 비교한다. 전체 누계에는 직전 동작의 반려도 들어 있다.
export function attemptWindow(a,b){
  if(!a?.attempts||!b?.attempts||a.jobId!==b.jobId||a.epoch!==b.epoch)return null;
  const ms=(b.approvedAtMs??b.approved)-(a.approvedAtMs??a.approved);
  const seconds=b.time-a.time;
  if(!(ms>0&&seconds>=0&&Number.isFinite(ms+seconds)))return null;
  const bins={};
  let count=0,rejected=0;
  if(Object.keys(a.attempts).some(k=>!b.attempts[k]))return null;
  for(const [key,now] of Object.entries(b.attempts)){
    const old=a.attempts[key]??{},diff={reasons:{}};
    for(const [field,value] of Object.entries(now)){
      if(typeof value!=='number')continue;
      const delta=value-(old[field]??0);
      if(!Number.isFinite(delta)||delta<0)return null;
      diff[field]=delta;
    }
    for(const [reason,n] of Object.entries(now.reasons)){
      const change=n-(old.reasons?.[reason]??0);
      if(change<0)return null;
      if(change)diff.reasons[reason]=change;
    }
    if(!diff.count)continue;
    if(diff.rejected>diff.count)return null;
    bins[key]=diff;
    count+=diff.count;rejected+=diff.rejected;
  }
  return {bins,count,rejected,rejectRate:count?rejected/count:null,ms,seconds,ratio:seconds*1000/ms};
}
export function summarizeProfile(samples){
  const bins=new Map();
  for(const sample of samples){
    if(sample.warmup)continue;
    for(const [name,ms] of Object.entries(sample)){
      if(!bins.has(name))bins.set(name,[]);
      if(Number.isFinite(ms)&&ms>=0)bins.get(name).push(ms);
    }
  }
  return Object.fromEntries(Array.from(bins,([name,a])=>{
    a.sort((x,y)=>x-y);
    const n=a.length;
    return [name,n?{count:n,median:(a[(n-1)>>1]+a[n>>1])/2,p95:a[Math.ceil(.95*n)-1],worst:a[n-1]}:null];
  }));
}
export function profiler(enabled,device){
  // 구간별 빈도표로 오래된 측정도 보존한다. 장시간 계측은 양자화 폭을 기록한다.
  const groups=new Map(),slots=[];
  let generation=0,epoch=-1,lastId=-1;
  const batches=new Map();
  // 일반 실행에서 별도 패스를 만들지 않고 1,024개 구간별 상수 크기 계수만 남긴다.
  const counters=new Map();
  let lastKey,settle='settle';
  function recordAttempt(key,row){
    if(key.probing||lastKey&&(key.epoch<lastKey.epoch||key.epoch===lastKey.epoch&&key.batchId<=lastKey.batchId))return;
    if(row.phase==='supply')settle='settleSupply';
    else if(['move','tilt','return'].includes(row.phase))settle='settleReturn';
    const bucket=(row.phase==='settle'?settle:row.phase)+'/'+(Math.floor(row.n/1024)*1024);
    if(!counters.has(bucket))counters.set(bucket,{count:0,rejected:0,reasons:{}});
    const stat=counters.get(bucket);
    stat.count++;
    if(row.salvaged){
      stat.recoveredBatches=(stat.recoveredBatches??0)+1;
      stat.recoveredSteps=(stat.recoveredSteps??0)+row.salvaged;
    }
    const {epoch,jobId,batchId,baseStep,throughSeq,layoutRevision,configRevision}=key;
    stat.last=lastKey={epoch,jobId,batchId,baseStep,throughSeq,layoutRevision,configRevision};
    if(row.rejected){
      stat.rejected++;
      if(Number.isFinite(row.elapsed))stat.retryMs=(stat.retryMs??0)+row.elapsed;
      const reason=row.rejected;
      stat.reasons[reason]=(stat.reasons[reason]??0)+1;
    }
    if(!row.rejected&&row.steps){
      for(const {us,w} of row.steps){
        const bin='dtUs'+Math.floor(Math.log2(Math.max(us,1)));
        stat[bin]=(stat[bin]??0)+1;
        if(row.sparse)stat.localRows=(stat.localRows??0)+w[100];
        else stat.rebuilds=(stat.rebuilds??0)+w[39];
      }
    }
    for(const field of ['requested','cap','submitted','accepted','us','bytes','events','encode','wait','inspect','restore','elapsed']){
      const value=row.rejected&&(field==='accepted'||field==='us')?0:row[field];
      if(Number.isFinite(value))stat[field]=(stat[field]??0)+value;
    }
  }
  function statsFor(bucket){
    if(!batches.has(bucket))batches.set(bucket,{requested:0,accepted:0,measured:0,quantized:0,retryMs:0});
    return batches.get(bucket);
  }
  function measured(bucket,ns){
    if(!(ns>=0&&Number.isFinite(ns)))return;
    const a=statsFor(bucket);
    a.measured++;if(!ns)a.quantized++;
  }
  function recordBatch(key,t){
    if(!enabled||key.epoch<epoch||key.epoch===epoch&&key.batchId<=lastId)return;
    epoch=key.epoch;lastId=key.batchId;
    const bucket=Math.floor(t.n/1024)*1024;
    const a=statsFor(bucket);
    a.requested+=t.requestedSteps;a.accepted+=t.acceptedSteps;a.effective=a.accepted/a.requested;
    a.retryMs+=t.retryMs??0;
    measured(bucket,t.gpuNs);
    add({effective:t.acceptedSteps/t.requestedSteps,simulatedUs:t.simulatedUs,cap:t.cap},t.n);
  }
  function collect(bucket,row){
    if(!groups.has(bucket))groups.set(bucket,new Map());
    const metrics=groups.get(bucket);
    for(const [key,x] of Object.entries(row)){
      if(!Number.isFinite(x)||x<0)continue;
      if(!metrics.has(key))metrics.set(key,{hist:new Map(),count:0,worst:0,unit:0});
      const m=metrics.get(key);
      m.total=(m.total??0)+x;
      if(m.hist.size>=2048){
        m.unit=m.unit?2*m.unit:.001;
        const next=new Map();
        for(const [value,count] of m.hist){
          const bin=Math.round(value/m.unit)*m.unit;
          next.set(bin,(next.get(bin)||0)+count);
        }
        m.hist=next;
      }
      const bin=m.unit?Math.round(x/m.unit)*m.unit:x;
      m.hist.set(bin,(m.hist.get(bin)||0)+1);
      m.count++;m.worst=Math.max(m.worst,x);
    }
  }
  function stats(metrics){
    return Object.fromEntries(Array.from(metrics||[],([name,{hist,count,worst,unit,total}])=>{
      const a=Array.from(hist).sort((x,y)=>x[0]-y[0]);
      function at(i){for(const [v,k] of a){if(i<k)return v;i-=k;}}
      return [name,{count,worst,unit,total,median:(at((count-1)>>1)+at(count>>1))/2,p95:at(Math.ceil(.95*count)-1)}];
    }));
  }
  const supported=enabled&&device?.features.has('timestamp-query');
  if(supported){
    const size=2048*8,U=GPUBufferUsage;
    for(let i=0;i<2;i++)slots.push({
      querySet:device.createQuerySet({type:'timestamp',count:2048}),
      gpu:device.createBuffer({size,usage:U.QUERY_RESOLVE|U.COPY_SRC}),
      cpu:device.createBuffer({size,usage:U.MAP_READ|U.COPY_DST}),
    });
  }
  let dropped=0;
  function add(row,population){
    if(!enabled)return;
    if(row.warmup)return;
    collect('all',row);
    if(population!=null)collect(Math.floor(population/1024)*1024,row);
  }
  function trace(population,trackBatch=false){
    const token=generation,slot=slots.find(s=>!s.busy),names=[];
    let reading=false;
    if(slot)slot.busy=true;
    else if(supported)dropped++;
    return {
      cancel(){if(slot&&!reading)slot.busy=false;},
      pass(enc,name){
        if(!slot)return enc.beginComputePass();
        if(names.length>=1024){dropped++;return enc.beginComputePass();}
        const i=names.length*2;
        names.push(name);
        return enc.beginComputePass({timestampWrites:{querySet:slot.querySet,beginningOfPassWriteIndex:i,endOfPassWriteIndex:i+1}});
      },
      resolve(enc){
        if(!slot||!names.length)return;
        enc.resolveQuerySet(slot.querySet,0,names.length*2,slot.gpu,0);
        enc.copyBufferToBuffer(slot.gpu,0,slot.cpu,0,names.length*16);
      },
      read(){
        if(!slot)return;
        const ready=slot.cpu.mapAsync(GPUMapMode.READ);
        reading=true;
        ready.then(()=>{
          if(generation!==token)return;
          const ticks=new BigUint64Array(slot.cpu.getMappedRange());
          if(names.length){
            const ns=Number(ticks[2*names.length-1]-ticks[0]);
            if(trackBatch)measured(Math.floor(population/1024)*1024,ns);
            add({gpuSpan:ns>0?ns/1e6:null,quantized:Number(ns===0)},population);
          }
          names.forEach((name,i)=>{
            const ns=Number(ticks[i*2+1]-ticks[i*2]);
            if(ns>0)add({[name]:ns/1e6},population);
          });
        }).catch(()=>{if(generation===token)dropped++;}).finally(()=>{slot.cpu.unmap();slot.busy=false;});
      }
    };
  }
  function report(){
    if(!enabled)return null;
    const byPopulation={};
    for(const [k,metrics] of groups)if(k!=='all')byPopulation[k]=stats(metrics);
    return {batches:Object.fromEntries(batches),timestamp:!!supported,dropped,...stats(groups.get('all')),byPopulation};
  }
  return {add,trace,recordBatch,recordAttempt,attempts:()=>structuredClone(Object.fromEntries(counters)),
    reset(){groups.clear();batches.clear();counters.clear();lastKey=null;settle='settle';epoch=lastId=-1;generation++;dropped=0;},report};
}
