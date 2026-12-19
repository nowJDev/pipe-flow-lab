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
  log.slots.push({data,complete:true});
  if(log.slots.length>2)log.slots.shift();
  log.entries=[];
}
export function restore(log,jobId,control,step){
  const slot=log.slots.findLast(s=>s.complete);
  if(log.jobId!==jobId||!slot)return null;
  const state=structuredClone(slot.data);
  if(step)for(const entry of log.entries){
    if(entry.dt)step(state,entry.dt,entry);
    else if(entry.seq>state.lastSeq)control(state,entry);
  }
  return state;
}
