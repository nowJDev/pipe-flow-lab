// 명시적으로 적용한 설정을 보존하고 현재 두 용기에 필요한 임시 전환만 계산한다.
import {planSelection} from './gallery.js';

export function selectPair(preference,pair,previousMm=0,accepted=false){
  const plan=planSelection(preference,pair);
  if(plan.kind!=='offer'||(!accepted&&(!previousMm||plan.effective.mm<previousMm)))
    return {plan,applied:preference,temporary:0};
  // 이전 모드의 d와 capacity가 새 Worker에서 간격 판정을 덮어쓰지 않도록 한다.
  const {d,capacity,...base}=preference;
  const applied={...base,mode:'legacy',mm:0};
  return {applied,temporary:plan.effective.mm,plan:planSelection(applied,pair)};
}

export function reusableProbe(r){
  return !!r?.valid&&!r.timeout&&r.births>0&&r.delta>=0&&r.delta<=1&&
    Number.isFinite(r.cpu+r.cost+r.p95+r.ratio)&&r.cpu>0&&r.cost>0&&
    (!r.empty||r.empty.valid)&&(!r.move||r.move.valid&&Number.isFinite(r.move.cpu+r.move.cost)&&
      r.move.cpu>0&&r.move.cost>0);
}

export function mixedAllowed(spec,mode,flag){
  return flag==='1'&&mode==='realtime'&&spec.mm===2.5&&spec.fluid==='water'&&
    spec.model==='pbf'&&['auto','cpu'].includes(spec.device)&&
    spec.cups.map(c=>c.type).sort().join('/')==='glass/honeycomb';
}
export function validSample(s,mixed){
  if(!s.buffer)return !mixed&&!!s.resident;
  const stride=mixed?64:48;
  if(!(s.buffer instanceof ArrayBuffer)||s.layout!==(mixed?3:2)||s.strideBytes!==stride||
    !Number.isSafeInteger(s.n)||s.n<0||s.buffer.byteLength<stride*s.n)return false;
  if(!mixed)return true;
  const f=new Float32Array(s.buffer),u=new Uint32Array(s.buffer);
  let units=0;
  for(let k=0;k<16*s.n;k+=16){
    if(!Number.isFinite(f[k]+f[k+1]+f[k+2]+f[k+3]+f[k+4]))return false;
    const n=u[k+13];
    if((n!==1&&n!==8)||f[k+12]!==Math.fround(n===8?.005:.0025))return false;
    units+=n;
  }
  return units+s.drained===s.initial+s.created;
}
