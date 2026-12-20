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
    return {buffer,release,async wait(pending){
      if(state!=='submitted')throw Error('읽기 중복');
      state='mapping';
      try{
        // 두 버퍼 중 하나가 먼저 실패해도 다른 버퍼가 반환될 때까지 재사용하지 않는다.
        const results=await Promise.allSettled(Array.isArray(pending)?pending:[pending]);
        if(state==='cancelled')throw Error('취소된 읽기 슬롯');
        const failed=results.find(r=>r.status==='rejected');
        if(failed)throw failed.reason;
        state='mapped';
      }catch(e){state='mapped';release();throw e;}
    },map(){
      if(state!=='submitted')throw Error('읽기 중복');
      state='mapped';
    },cancel(){
      if(state==='released'||state==='cancelled')return;
      if(state==='mapping'){state='cancelled';return;}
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
// 복구 후 다음 스텝이 같은 벽과 급수원을 사용하도록 승인 당시의 자세를 복제한다.
function sameMotion(s,r){
  const equal=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<1e-7;
  const match=(a,b,keys)=>a==null||b==null?a==null&&b==null:
    keys.every(k=>a[k]==null&&b[k]==null||equal(a[k],b[k]));
  // 원형 용기의 생략된 회전축은 첫 CPU advance 후 명시적인 0이 된다.
  const pose=(a,b)=>a?.type===b?.type&&match(a,b,['x','y','z'])&&
    ['rx','ry','a'].every(k=>equal(a?.[k]??0,b?.[k]??0));
  const poses=(a=[],b=[])=>a.length===b.length&&a.every((c,i)=>pose(c,b[i]));
  const guide=(a,b)=>match(a,b,['x','y','z','top','neck','height','stem']);
  const a=s.action,b=r.action;
  return (s.layoutRevision??0)===(r.layoutRevision??0)&&!!s.pour===!!r.pour&&
    s.streamId===r.streamId&&poses(s.cups,r.cups)&&poses(s.targets,r.targets)&&
    match(a,b,['from','start','hold','duration','speed','planId'])&&
    pose(a?.home,b?.home)&&poses(a?.points,b?.points)&&
    guide(a?.guide,b?.guide)&&guide(a?.pendingGuide,b?.pendingGuide);
}
export function approval(s){
  const {step,created,drained,n,serial,lastSeq,cursor,time,remainder,requestedMl,unsent}=s;
  const {counts,events,flux,paths,leaks,transfer,returned}=s.inv;
  return {step,created,drained,n,serial,lastSeq,cursor,time,remainder,requestedMl,unsent,
    ...structuredClone({dose:s.dose,inletCup:s.inletCup,carries:s.carries,cups:s.cups,targets:s.targets,action:s.action,pour:s.pour,
      streamId:s.streamId,layoutRevision:s.layoutRevision,obstacle:s.obstacle,blockedUntil:s.blockedUntil}),
    id:s.id.slice(0,n),inv:structuredClone({counts,events,flux,paths,leaks,transfer,returned})};
}
// GPU가 입자 버퍼를 되돌린 단일 이동 스텝에만 적용한다. 새 입자가 생긴 구간은 재생으로 넘긴다.
export function retryMotion(s,saved,error,dt,attempt){
  const numeric=error.rolledBack&&error.failure?.cause==='particle'&&error.failure.sum===s.n&&error.failure.n===s.n;
  if(!saved||!(error.refine||error.wallRetry||numeric)||s.pour||saved.pour||s.step!==saved.step||
    s.time!==saved.time||s.n!==saved.n||s.lastSeq!==saved.lastSeq)return null;
  const {cups,targets,action,obstacle,blockedUntil}=saved;
  Object.assign(s,structuredClone({cups,targets,action,obstacle,blockedUntil}));
  return attempt<6?Math.floor(Math.round(dt*1e6)/2)/1e6:0;
}
export function confirmReplay(s,r){
  if(s.dose?.id!==r.dose?.id||s.dose?.left!==r.dose?.left||s.inletCup!==r.inletCup||
    [0,1].some(i=>s.carries?.[i]!==r.carries?.[i]))throw RangeError('복구 정량 급수 불일치');
  if(!sameMotion(s,r))throw RangeError('복구 자세·동작·급수·배치 불일치');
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
// 단일 스텝 복구는 닫힌 노즐과 되돌린 GPU 승인본에서만 시험한다.
export function bridgeMotion(s,budget,advance){
  if(s.pour||s.validation||!s.n)throw Error('복구 대상이 아닌 스텝');
  const state=structuredClone(Object.fromEntries(Object.entries(s).filter(([k,v])=>
    !['wallCaches','cpuBackup','list','nearCount'].includes(k)&&typeof v!=='function')));
  const dt=advance(state,budget);
  if(!(dt>=1e-6&&dt<=budget+1e-12&&Math.abs(state.time-s.time-dt)<1e-9)||
    !(state.compression>=0&&state.compression<=.02)||state.step!==s.step+1||
    state.n!==s.n||state.created!==s.created||state.serial!==s.serial||state.drained!==s.drained||
    state.inv.counts.reduce((a,b)=>a+b,0)!==s.n||state.inv.leaks!==s.inv.leaks||
    state.n+state.drained!==state.initial+state.created||
    ['requestedMl','remainder','unsent','lastSeq'].some(k=>state[k]!==s[k]))
    throw Error('CPU 보조 계산 승인 실패');
  for(let i=0;i<s.n;i++)if(state.id[i]!==s.id[i])throw Error('CPU 보조 입자 ID 불일치');
  return {state,dt};
}
