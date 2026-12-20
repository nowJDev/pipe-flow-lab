// 복구용 두 슬롯과 그 뒤에 승인된 명령·시간 간격을 보관한다.
import {observe} from '../ports.js';
import {model} from '../geometry/compile.js';

export function observeCandidate(s,k,i,before,after,dt){
  const id=s.id[i],items=s.inv.tracks[k];
  const item=items.get(id)||{};
  item.point=before;
  item.time=s.time-dt;
  items.set(id,item);
  observe(s.inv,k,id,model(s.cups[k].type),after,s.d,s.time,s.unit);
}

export const pointBytes=64;
export function checkBudget(capacity,limits){
  if(!Number.isSafeInteger(capacity)||capacity<=0||
    capacity*pointBytes>Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)||
    limits.maxStorageBuffersPerShaderStage<8)throw Error('WebGPU 상주 입자 한도 초과');
}

export const journal=jobId=>({jobId,slots:[],entries:[]});
export function retain(log,state){
  // 복사 도중 실패해도 앞선 슬롯과 재생 기록은 유효하다.
  const data=structuredClone(Object.fromEntries(Object.entries(state).filter(([key,v])=>key!=='wallCaches'&&typeof v!=='function')));
  const previous=log.slots.findLast(slot=>slot.complete);
  const base=previous?.offset||0;
  log.entries.splice(0,base);
  if(previous)previous.offset=0;
  log.slots=previous?[previous]:[];
  log.slots.push({data,complete:true,offset:log.entries.length});
}
export function restore(log,jobId,control,step){
  const slot=log.slots.findLast(s=>s.complete);
  if(log.jobId!==jobId||!slot)return null;
  const state=structuredClone(slot.data);
  if(step)for(const entry of log.entries.slice(slot.offset)){
    if(entry.clearPaths)state.inv.paths?.clear();
    else if(entry.dt)step(state,entry.dt,entry);
    else if(entry.seq>state.lastSeq)control(state,entry);
  }
  return state;
}
// 한 스텝의 예측·짝수 회 보정·속도·마무리는 홀수 번 버퍼를 바꾼다.
export const acceptedIndex=(initial,count)=>initial^(count&1);
export function readSlots(buffers){
  const free=new Set(buffers);
  return {take(){
    if(!free.size)return null;
    const buffer=free.values().next().value;
    free.delete(buffer);
    let state='submitted';
    function release(){
      if(state!=='mapped')throw Error('읽기 슬롯 순서 오류');
      buffer.unmap?.();state='released';free.add(buffer);
    }
    return {buffer,release,map(){
      if(state!=='submitted')throw Error('읽기 중복');
      state='mapped';
    },cancel(){
      if(state==='released')return;
      state='mapped';release();
    }};
  }};
}
export function frameQueue(){
  const slots=[false,false];
  let next,closed=false;
  function request(draw){
    if(closed)return;
    const i=slots.indexOf(false);
    if(i<0){next=draw;return;}
    slots[i]=true;
    const release=()=>{
      slots[i]=false;
      if(next){const task=next;next=null;request(task);}
    };
    try{Promise.resolve(draw(i)).then(release,release);}
    catch(e){release();throw e;}
  }
  return {request,close(){closed=true;next=null;}};
}
export function approval(s){
  const {step,created,drained,n,serial,lastSeq,cursor,time,remainder,requestedMl,unsent}=s;
  const {counts,events,flux,paths,leaks,transfer,returned}=s.inv;
  return {step,created,drained,n,serial,lastSeq,cursor,time,remainder,requestedMl,unsent,
    id:s.id.slice(0,n),inv:structuredClone({counts,events,flux,paths,leaks,transfer,returned})};
}
export function confirmReplay(s,r){
  for(const k of ['transfer','returned'])if(s.inv[k]!==r.inv[k])throw RangeError('복구 전달 누계 불일치');
  const ports=new Set([...Object.keys(s.inv.flux||{}),...Object.keys(r.inv.flux||{})]);
  for(const key of ports)for(const direction of ['positive','negative']){
    if(s.inv.flux?.[key]?.[direction]!==r.inv.flux?.[key]?.[direction])throw RangeError('복구 출구 누계 불일치');
  }
  if(s.inv.paths?.size!==r.inv.paths?.size)throw RangeError('복구 출구 입자 수 불일치');
  for(const [id,hits] of s.inv.paths||[]){
    const actual=r.inv.paths.get(id);
    if(actual?.length!==hits.length||hits.some(([port,sign,t],i)=>
      port!==actual[i][0]||sign!==actual[i][1]||Math.abs(t-actual[i][2])>1e-7))throw RangeError('복구 통과 순서 불일치');
  }
  const same=['step','created','drained','n','serial','lastSeq','cursor'].every(k=>r[k]===s[k])&&
    Math.round(s.time*1e6)===Math.round(r.time*1e6)&&
    ['remainder','requestedMl','unsent'].every(k=>Math.round((s[k]||0)*1e9)===Math.round((r[k]||0)*1e9));
  if(!same||!r.inv.counts.every((n,i)=>s.inv.counts[i]===n)||s.inv.events.length!==r.inv.events.length||
    s.inv.events.some((e,i)=>e[1]!==r.inv.events[i][1]||Math.abs(e[0]-r.inv.events[i][0])>.004167)||
    (r.inv.leaks||0)>(s.inv.leaks||0))throw RangeError('복구 후 승인 시간·재고·통과 사건 불일치');
  for(let i=0;i<s.n;i++)if(s.id[i]!==r.id[i])throw RangeError('복구 입자 ID 불일치');
}
