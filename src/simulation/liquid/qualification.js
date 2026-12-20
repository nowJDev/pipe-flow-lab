// 표시 품질, 급수량과 진행률을 물리 오차와 별개로 판정한다.
import {nextLevel} from '../../display-quality.js';
import {allNames} from './vessels.js';
import {spacingPlan} from './gallery.js';
import {homes} from './controls.js';
import {levels,resolveMode} from './backend.js';
import {displayStats} from './validation.js';
export const compressionOK=x=>Number.isFinite(x)&&x>=0&&x<=.02;
export function qualify({mm,time,created,initial,n,drained,block,unsent=0,mode='legacy',capacity=levels.get(mm)}){
  const unit=mm**3/1000,ml=created*unit;
  const room=(capacity-initial)*unit;
  const pace=time>=(mode==='legacy'?5.7:5.88),quantity=ml>=294&&ml<=306;
  const delta=Math.abs(initial+created-n-drained);
  return {ml,room,pace,quantity,delta,error:initial+created?delta/(initial+created):null,
    pass:room>=300&&pace&&quantity&&!delta&&!block&&!unsent};
}
export function chooseDisplay(history,{level,budget=1000/30},request){
  if(request!=='auto')return Number(request);
  return nextLevel(history,level,{budget}).level;
}
export function coverage(){
  const models=Object.keys(allNames),problems=[];
  let pairs=0;
  for(const a of models)for(const b of models){
    const cups=homes([a,b]),plan=spacingPlan(cups,0);
    const right=cups[0].x+(cups[0].bounds?.[3]??cups[0].R+.012);
    const left=cups[1].x+(cups[1].bounds?.[0]??(b==='mug'?-.077:-cups[1].R-.012));
    if(!(right<left&&(!plan.ok?plan.reason:plan.mm>0)))problems.push([a,b]);
    pairs++;
  }
  return {models:models.length,pairs,problems};
}

// 판정은 승인된 정수 시간과 입자 수로만 한다. 표본 수신 지연과 정지 여부는 별도로 기록한다.
export function supplyTimeline({start,approvals,mm}){
  if(!Number.isFinite(start?.appliedAtMs))return null;
  const elapsed=s=>s.approvedAtMs-start.appliedAtMs;
  const ml=s=>(s?.created??0)*mm**3/1000;
  const at=approvals.find(a=>ml(a)>=294);
  const cumulativeMl=Array.from({length:6},(_,i)=>ml(approvals.findLast(a=>elapsed(a)<=(i+1)*1000)));
  return {cumulativeMl,first294Ms:at?elapsed(at):null,metDeadline:!!at&&elapsed(at)<=6000};
}
export function validateSupply(trace){
  const {kind,mode,mm,capacity,start,jobId,approvals,invalid,frames=[]}=trace;
  const errors=new Set();
  if(invalid)errors.add(invalid);
  if(!Number.isFinite(start?.appliedAtMs)||!Number.isFinite(start.time)||!Number.isInteger(start.step))
    return {safe:false,pass:false,errors:[...errors,'급수 적용 시각 없음']};
  if(start.jobId!==jobId||!['real','sim','audit','audit6','sweep'].includes(kind))errors.add('측정 작업 불일치');
  const plan=['precision','realtime'].includes(mode)?resolveMode(mode):null;
  if(!plan||mm!==plan.mm||capacity!==plan.capacity)
    errors.add('모드 설정 불일치');
  const end=start.appliedAtMs+(kind==='real'?6000:120000),unitPL=mm**3*1e6;
  let last=start,timeUs=0,peak=0,firstMs=null,count=0;
  for(const a of approvals){
    if(a.approvedAtMs>end)continue;
    if(a.jobId!==jobId||a.epoch!==start.epoch||!Number.isFinite(a.approvedAtMs)||a.approvedAtMs<(last.approvedAtMs??start.appliedAtMs)
      ||!Number.isInteger(a.step)||a.step<=last.step)errors.add('승인 순서');
    const us=Math.round((a.time-start.time)*1e6);
    if(!Number.isInteger(us)||us<=timeUs||us>6000000)errors.add('모의 시간');
    if(![a.created,a.n,a.drained].every(v=>Number.isInteger(v)&&v>=0)||a.n>capacity||
      a.initial!==0||a.created!==a.n+a.drained||a.created<(last.created??0))errors.add('입자 수지');
    const rem=Math.round(a.remainder*1e9),requested=Math.round(a.requestedMl*1e9);
    if(requested!==us*50000||rem<0||rem>=unitPL||requested!==a.created*unitPL+rem)errors.add('급수 수지');
    if(a.block||(a.unsent??0)!==0)errors.add(a.block||'미공급');
    if(a.flags!==0)errors.add('물리 계산 오류');
    if(!compressionOK(a.compression))errors.add('압축 허용 범위 초과');
    if(['audit6','sweep'].includes(kind)&&a.auditedSteps!==a.step-start.step)errors.add('관통 검사 스텝 누락');
    if(a.leaks>0||['audit','audit6','sweep'].includes(kind)&&a.leaks!==0)errors.add(a.leaks>0?'고체 관통':'미측정 관통');
    if(a.created>0)firstMs??=a.approvedAtMs-start.appliedAtMs;
    peak=Math.max(peak,a.compression);
    timeUs=us;last=a;count++;
  }
  if(!count)return {kind,safe:false,pass:false,errors:[...errors,'기한 내 승인 없음'],ml:null,time:null};
  const time=timeUs/1e6,q=qualify({...last,mode,mm,capacity,time});
  const display=kind==='real'?displayStats(frames.filter(f=>!f.interpolated),start.appliedAtMs,6000,approvals):null;
  const safe=!errors.size;
  if(kind==='real'){
    if(!q.pace)errors.add('진행률');
    if(!q.quantity)errors.add('생성량');
    if(!display.basic)errors.add('화면 성능');
  }else if(timeUs!==(['audit','sweep'].includes(kind)?250000:6000000))errors.add('모의 종료 시각');
  return {kind,safe,pass:!errors.size,timeline:supplyTimeline(trace),errors:[...errors],time,progress:time/6,pace:q.pace,quantity:q.quantity,
    ml:q.ml,created:last.created,remainder:last.remainder,leaks:last.leaks,level:last.level,peak,firstMs,display,
    steps:last.step-start.step,count,elapsedMs:last.approvedAtMs-start.appliedAtMs,
    sentAtMs:trace.sentAtMs,appliedAtMs:start.appliedAtMs,approvedAtMs:last.approvedAtMs,receivedAtMs:last.receivedAtMs};
}

export function qualifySeries(real,sim,audit){
  const passed=real.filter(s=>s.pass).length;
  const cases=[...real,...sim];
  const sameWorker=!cases.some(r=>r.worker!=null||r.backend!=null)||
    cases.every(r=>r.worker&&r.worker===cases[0].worker&&r.backend==='WebGPU 상주');
  const safe=sameWorker&&real.length===5&&sim.length===5&&real.every(s=>s.safe)&&sim.every(s=>s.safe&&s.pass)&&audit?.pass===true;
  return {passed,safe,pass:safe&&passed>=3};
}
