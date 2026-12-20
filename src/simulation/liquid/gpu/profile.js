// 호스트 경과 시간과 선택적 GPU 패스 시간을 독립적인 표본으로 기록한다.
export const stamp=()=>performance.timeOrigin+performance.now();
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
  const samples=[],slots=[];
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
    if(samples.length>=65536)samples.splice(0,8192);
    samples.push({row,bucket:population==null?null:Math.floor(population/1024)*1024});
  }
  function trace(population){
    const slot=slots.find(s=>!s.busy),names=[];
    if(slot)slot.busy=true;
    else if(supported)dropped++;
    return {
      pass(enc,name){
        if(!slot||names.length>=1024)return enc.beginComputePass();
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
        slot.cpu.mapAsync(GPUMapMode.READ).then(()=>{
          const ticks=new BigUint64Array(slot.cpu.getMappedRange());
          names.forEach((name,i)=>add({[name]:Number(ticks[i*2+1]-ticks[i*2])/1e6},population));
        }).catch(()=>dropped++).finally(()=>{slot.cpu.unmap();slot.busy=false;});
      }
    };
  }
  function report(){
    if(!enabled)return null;
    const groups=new Map();
    for(const {row,bucket} of samples){
      if(bucket==null)continue;
      if(!groups.has(bucket))groups.set(bucket,[]);
      groups.get(bucket).push(row);
    }
    const byPopulation=Object.fromEntries(Array.from(groups,([key,rows])=>[key,summarizeProfile(rows)]));
    return {timestamp:!!supported,dropped,...summarizeProfile(samples.map(x=>x.row)),byPopulation};
  }
  return {add,trace,reset(){samples.length=0;dropped=0;},report};
}
