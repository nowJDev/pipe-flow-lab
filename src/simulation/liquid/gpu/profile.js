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
  // 구간별 빈도표로 오래된 측정도 보존한다. 장시간 계측은 양자화 폭을 기록한다.
  const groups=new Map(),slots=[];
  let generation=0;
  function collect(bucket,row){
    if(!groups.has(bucket))groups.set(bucket,new Map());
    const metrics=groups.get(bucket);
    for(const [key,x] of Object.entries(row)){
      if(!Number.isFinite(x)||x<0)continue;
      if(!metrics.has(key))metrics.set(key,{hist:new Map(),count:0,worst:0,unit:0});
      const m=metrics.get(key);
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
    return Object.fromEntries(Array.from(metrics||[],([name,{hist,count,worst,unit}])=>{
      const a=Array.from(hist).sort((x,y)=>x[0]-y[0]);
      function at(i){for(const [v,k] of a){if(i<k)return v;i-=k;}}
      return [name,{count,worst,unit,median:(at((count-1)>>1)+at(count>>1))/2,p95:at(Math.ceil(.95*count)-1)}];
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
  function trace(population){
    const token=generation,slot=slots.find(s=>!s.busy),names=[];
    if(slot)slot.busy=true;
    else if(supported)dropped++;
    return {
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
        slot.cpu.mapAsync(GPUMapMode.READ).then(()=>{
          if(generation!==token)return;
          const ticks=new BigUint64Array(slot.cpu.getMappedRange());
          names.forEach((name,i)=>add({[name]:Number(ticks[i*2+1]-ticks[i*2])/1e6},population));
        }).catch(()=>dropped++).finally(()=>{slot.cpu.unmap();slot.busy=false;});
      }
    };
  }
  function report(){
    if(!enabled)return null;
    const byPopulation={};
    for(const [k,metrics] of groups)if(k!=='all')byPopulation[k]=stats(metrics);
    return {timestamp:!!supported,dropped,...stats(groups.get('all')),byPopulation};
  }
  return {add,trace,reset(){groups.clear();generation++;dropped=0;},report};
}
