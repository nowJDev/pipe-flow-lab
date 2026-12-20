// 공유 메모리 풀을 물리 Worker 안에서만 사용하고 전체 스텝 비용을 대조한다.
import {adjacency} from '../adjacency.js';
import {experiment,prepare,cpuStep} from '../engine.js';
import {measure} from '../inventory.js';

export function support(env){
  const reason=!env.crossOriginIsolated?'페이지 격리 없음 · 공유 메모리 미지원':
    typeof env.SharedArrayBuffer!=='function'?'공유 메모리 미지원':
    typeof env.WebAssembly?.Memory!=='function'?'WebAssembly 메모리 미지원':
    typeof env.Worker!=='function'?'하위 Worker 미지원':
    typeof env.Atomics?.wait!=='function'?'Atomics 동기화 미지원':'';
  return {ok:!reason,reason};
}
export const available=env=>support(env).ok;
export function layout(cap){
  const rows=131136,offsets=rows+36*cap,edges=offsets+4*(cap+1);
  const initial=Math.ceil((edges+64*cap*20)/65536);
  if(!Number.isInteger(cap)||cap<=0||initial>4096)throw RangeError('공유 메모리 한도 초과');
  return {rows,offsets,edges,initial};
}
export function verifyReply(ctrl,count,epoch){
  if(Atomics.load(ctrl,0)!==epoch||Atomics.load(ctrl,1)!==count)throw Error('이전 작업 응답');
  for(let i=0;i<count;i++)if(Atomics.load(ctrl,i+4)!==epoch)throw Error('이전 작업 응답');
}
export function dispatch(ctrl,count,phase,n,timeout=500){
  if(![2,4,8].includes(count)||count+4>ctrl.length||![1,2].includes(phase)||
     !Number.isInteger(n)||n<1||!Number.isFinite(timeout)||timeout<=0)throw RangeError('병렬 작업 범위 오류');
  ctrl[2]=n;ctrl[3]=phase;
  Atomics.store(ctrl,1,0);
  const epoch=(Atomics.add(ctrl,0,1)+1)|0;
  Atomics.notify(ctrl,0);
  const until=performance.now()+timeout;
  for(;;){
    const done=Atomics.load(ctrl,1);
    if(done>=count)break;
    if(Atomics.wait(ctrl,1,done,until-performance.now())==='timed-out')throw Error('병렬 응답 시간 초과');
  }
  verifyReply(ctrl,count,epoch);
}
export async function createPool(cap,count){
  if(![2,4,8].includes(count))throw RangeError('병렬 스레드 수 오류');
  const plan=layout(cap),threads=[],timers=[];
  let disposed=false;
  const memory=new WebAssembly.Memory({initial:plan.initial,maximum:4096,shared:true});
  const response=await fetch(new URL('./pbf.wasm',import.meta.url),{signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw Error('WASM 로드 실패 · HTTP '+response.status);
  const module=await WebAssembly.compile(await response.arrayBuffer());
  function dispose(){
    if(disposed)return;
    disposed=true;
    timers.forEach(clearTimeout);
    threads.forEach(t=>t.terminate());
  }
  try{
    await Promise.all(Array.from({length:count},(_,id)=>new Promise((resolve,reject)=>{
      const t=new Worker(new URL('./thread.js',import.meta.url),{type:'module'});
      threads.push(t);
      const timer=setTimeout(()=>reject(Error('하위 Worker 시작 시간 초과')),2000);
      timers.push(timer);
      t.onmessage=e=>{
        if(disposed)return;
        clearTimeout(timer);
        if(e.data===true)resolve();else reject(Error('하위 Worker 시작 응답 오류'));
      };
      t.onerror=e=>{e.preventDefault();clearTimeout(timer);reject(Error(e.message));};
      t.postMessage({memory,module,...plan,id,count});
    })));
  }catch(e){dispose();throw e;}
  const buffer=memory.buffer,ctrl=new Int32Array(buffer,131072,16);
  const data=new Float32Array(buffer,plan.rows,9*cap),offsets=new Int32Array(buffer,plan.offsets,cap+1);
  const edges=new Float32Array(buffer,plan.edges),ids=new Int32Array(buffer,plan.edges);
  const links=new Int32Array(cap*64),cursor=new Int32Array(cap);
  function correct(s,p){
    if(disposed)throw Error('폐기한 병렬 작업');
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
    if(!Number.isFinite(max))throw Error('병렬 밀도 계산 오류');
    if(max<.0005)return false;
    dispatch(ctrl,count,2,s.n);
    // 전 입자의 응답을 확인한 뒤에만 JS 상태에 보정을 적용한다.
    for(let i=0;i<s.n;i++){
      const a=i*9;
      if(!Number.isFinite(data[a+6]+data[a+7]+data[a+8]))throw Error('병렬 위치 보정 오류');
    }
    for(let i=0;i<s.n;i++){
      const a=i*9;
      s.dx[i]=data[a+6];s.dy[i]=data[a+7];s.dz[i]=data[a+8];
    }
    return true;
  }
  return {correct,dispose,count};
}
// 같은 승인 스텝에서 ID별 위치와 생성·유출·재고를 검사한 후 비용을 비교한다.
export function compareTrial(a,b){
  const reject=reason=>({valid:false,rms:null,reason});
  if(!a.n||!b.n)return reject('빈 표본');
  if(a.step!==b.step||a.d!==b.d||a.d<=0)return reject('스텝 또는 간격 불일치');
  const balanced=s=>s.initial+s.created===s.n+s.drained&&
    s.inv.counts.reduce((sum,n)=>sum+n,0)===s.n;
  if(!balanced(a)||!balanced(b)||['n','initial','created','drained'].some(k=>a[k]!==b[k])||
    ['transfer','returned','leaks'].some(k=>a.inv[k]!==b.inv[k])||
    a.inv.counts.some((n,i)=>n!==b.inv.counts[i])||
    a.inv.events.length!==b.inv.events.length||
    a.inv.events.some((e,i)=>e[1]!==b.inv.events[i][1]))return reject('재고·유출 불일치');
  const ids=new Map();
  for(let i=0;i<a.n;i++)ids.set(a.id[i],i);
  let sum=0;
  for(let j=0;j<b.n;j++){
    const i=ids.get(b.id[j]);
    if(i===undefined)return reject('입자 ID 불일치');
    ids.delete(b.id[j]);
    sum+=(a.x[i]-b.x[j])**2+(a.y[i]-b.y[j])**2+(a.z[i]-b.z[j])**2;
  }
  const rms=Math.sqrt(sum/b.n);
  if(!Number.isFinite(rms))return reject('위치 결측');
  return {valid:rms<=.01*a.d,rms,reason:rms<=.01*a.d?'':'위치 오차 초과'};
}

export async function tune(s,spec){
  const capability=support(globalThis);
  if(!capability.ok)return capability.reason+' · JS';
  const cores=(navigator.hardwareConcurrency||1)-1;
  if(cores<2)return '코어 부족 · JS';
  const seed={...spec,cups:s.cups,d:s.d,capacity:s.capacity,fill:Math.min(150,s.fill||100)};
  function bench(pool){
    const b=experiment(structuredClone(seed));b.pool=pool;b.pour=true;
    let t;
    for(let i=0;i<6;i++){
      if(i===2)t=performance.now();
      cpuStep(b,prepare(b));
      measure(b);
      if(pool&&!b.pool)throw Error(b.reason);
    }
    return {b,cost:performance.now()-t};
  }
  const pages=layout(s.capacity).initial;
  const ref=bench(),notes=['JS '+ref.cost.toFixed(1),'공유 메모리 '+(pages/16).toFixed(1)+' MiB'];
  let best=ref.cost;
  for(const count of [2,4,8]){
    if(count>cores)break;
    let pool;
    try{
      pool=await createPool(s.capacity,count);
      const {b,cost}=bench(pool);
      const {valid,rms,reason}=compareTrial(ref.b,b);
      notes.push(count+'스레드 '+(valid?cost.toFixed(1):reason)+
        (rms==null?'':' · RMS '+(rms/s.d).toPrecision(3)+'d'));
      if(valid&&cost<best){best=cost;s.pool?.dispose();s.pool=pool;pool=null;}
    }catch(e){notes.push(e.message);break;}
    finally{pool?.dispose();}
  }
  return (s.pool?'WASM '+s.pool.count+'스레드':'JS')+' · 4스텝 ms · '+notes.join(' / ');
}
