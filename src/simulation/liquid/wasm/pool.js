// 공유 메모리 풀을 물리 Worker 안에서만 사용하고 전체 스텝 비용을 대조한다.
import {adjacency} from '../adjacency.js';
import {experiment,prepare,cpuStep} from '../engine.js';
export const available=env=>!!(env.crossOriginIsolated&&env.SharedArrayBuffer&&env.WebAssembly?.Memory&&env.Worker);
export function layout(cap){
  const rows=131136,offsets=rows+36*cap,edges=offsets+4*(cap+1);
  const initial=Math.ceil((edges+64*cap*20)/65536);
  if(!Number.isInteger(cap)||cap<=0||initial>4096)throw RangeError('공유 메모리 한도 초과');
  return {rows,offsets,edges,initial};
}
export function dispatch(ctrl,count,phase,n,timeout=500){
  ctrl[2]=n;ctrl[3]=phase;
  Atomics.store(ctrl,1,0);
  const epoch=Atomics.add(ctrl,0,1)+1;
  Atomics.notify(ctrl,0);
  const until=performance.now()+timeout;
  for(;;){
    const done=Atomics.load(ctrl,1);
    if(done===count)break;
    if(Atomics.wait(ctrl,1,done,until-performance.now())==='timed-out')throw Error('병렬 응답 시간 초과');
  }
  for(let i=0;i<count;i++)if(Atomics.load(ctrl,i+4)!==epoch)throw Error('이전 작업 응답');
}
export async function createPool(cap,count){
  const plan=layout(cap),threads=[];
  const memory=new WebAssembly.Memory({initial:plan.initial,maximum:4096,shared:true});
  const module=await WebAssembly.compile(await (await fetch(new URL('./pbf.wasm',import.meta.url))).arrayBuffer());
  const dispose=()=>threads.forEach(t=>t.terminate());
  try{
    await Promise.all(Array.from({length:count},(_,id)=>new Promise((resolve,reject)=>{
      const t=new Worker(new URL('./thread.js',import.meta.url),{type:'module'});
      threads.push(t);
      const timer=setTimeout(()=>reject(Error('하위 Worker 시작 시간 초과')),2000);
      t.onmessage=()=>{clearTimeout(timer);resolve();};
      t.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
      t.postMessage({memory,module,...plan,id,count});
    })));
  }catch(e){dispose();throw e;}
  const buffer=memory.buffer,ctrl=new Int32Array(buffer,131072,16);
  const data=new Float32Array(buffer,plan.rows,9*cap),offsets=new Int32Array(buffer,plan.offsets,cap+1);
  const edges=new Float32Array(buffer,plan.edges),ids=new Int32Array(buffer,plan.edges);
  const links=new Int32Array(cap*64),cursor=new Int32Array(cap);
  function correct(s,p){
    adjacency(s.n,p,offsets,links,cursor);
    for(let i=0;i<s.n;i++){
      const a=i*9;
      data[a]=s.solid[i];data[a+1]=s.nx[i];data[a+2]=s.ny[i];data[a+3]=s.nz[i];
    }
    for(let i=0;i<2*p.count;i++){
      const sign=links[i]>0?1:-1,k=Math.abs(links[i])-1,a=i*5;
      ids[a]=sign>0?p.b[k]:p.a[k];edges[a+1]=p.w[k];
      edges[a+2]=sign*p.gx[k];edges[a+3]=sign*p.gy[k];edges[a+4]=sign*p.gz[k];
    }
    dispatch(ctrl,count,1,s.n);
    let max=0;
    for(let i=0;i<s.n;i++)max=Math.max(max,data[i*9+4]-1);
    if(max<.0005)return false;
    dispatch(ctrl,count,2,s.n);
    for(let i=0;i<s.n;i++){
      const a=i*9;
      s.dx[i]=data[a+6];s.dy[i]=data[a+7];s.dz[i]=data[a+8];
    }
    return true;
  }
  return {correct,dispose,count};
}
export async function tune(s,spec){
  if(!available(globalThis))return '공유 메모리 미지원 · JS';
  const cores=navigator.hardwareConcurrency-1;
  if(cores<2)return '코어 부족 · JS';
  const seed={...spec,cups:s.cups,d:s.d,capacity:s.capacity,fill:Math.min(150,s.fill||100)};
  function bench(pool){
    const b=experiment(structuredClone(seed));b.pool=pool;b.pour=true;
    let t;
    for(let i=0;i<6;i++){
      if(i===2)t=performance.now();
      cpuStep(b,prepare(b));
      if(pool&&!b.pool)throw Error(b.reason);
    }
    return {b,cost:performance.now()-t};
  }
  const ref=bench(),notes=['JS '+ref.cost.toFixed(1)];
  let best=ref.cost;
  for(const count of [2,4,8]){
    if(count>cores)break;
    let pool;
    try{
      pool=await createPool(s.capacity,count);
      const {b,cost}=bench(pool);
      let sum=0;
      for(const k of ['x','y','z'])for(let i=0;i<b.n;i++)sum+=(b[k][i]-ref.b[k][i])**2;
      const valid=b.n===ref.b.n&&Math.sqrt(sum/b.n)<=.01*s.d;
      notes.push(count+'스레드 '+(valid?cost.toFixed(1):'위치 불일치'));
      if(valid&&cost<best){best=cost;s.pool?.dispose();s.pool=pool;pool=null;}
    }catch(e){notes.push(e.message);break;}
    finally{pool?.dispose();}
  }
  return (s.pool?'WASM '+s.pool.count+'스레드':'JS')+' · 4스텝 ms · '+notes.join(' / ');
}
