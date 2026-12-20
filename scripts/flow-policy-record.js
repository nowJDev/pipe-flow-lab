// 벽면 정책 본시험의 행만 조합해 표본 원자료에서 판정을 다시 계산한다.
import {policyMatrix} from '../src/simulation/flow/wall-series.js';

export function policyRows(rows){
  const sets={A:[],B:[],C:[],D:[]};
  const skip=reason=>({status:'incomparable',reason});
  if(rows.length!==36)return skip('네 정책 × 세 격자 × 세 반복 필요');
  const first=rows[0];
  for(const r of rows){
    const id=r?.requestedPolicy;
    if(!Object.hasOwn(sets,id)||![1,2,3].includes(r.run)||![64,128,256].includes(r.d))
      return skip('정책·격자·반복 번호 오류');
    if(!r.deviceId||r.deviceId!==first.deviceId||!r.worker||r.worker!==first.worker||
       r.steps!==2128||r.timeD!==2128*.065/16||r.audited!==true||r.failed||r.interrupted)
      return skip('장치·버전·시각 또는 검산 불일치');
    const applied=r.movedTiles?(r.extendedRows?'D':'B'):(r.extendedRows?'C':'A');
    if(r.appliedPolicy!==applied||r.wallPlanId!==r.planId||!Number.isSafeInteger(r.eligibleTiles)||
       r.eligibleTiles<r.movedTiles||r.movedTiles&&!('BD'.includes(id))||r.extendedRows&&!('CD'.includes(id)))
      return skip('배치 또는 적용 증거 불일치');
    const run=sets[id][r.run-1]??=[];
    if(run.some(v=>v.d===r.d))return skip('반복별 격자 중복');
    run.push(r);
  }
  for(const runs of Object.values(sets)){
    if(![0,1,2].every(i=>runs[i]?.length===3))return skip('반복 누락');
    for(const rows of runs)rows.sort((a,b)=>a.d-b.d);
  }
  return policyMatrix(sets);
}

export function policyPassed(c){
  return c.status==='diagnostic'&&Object.values(c.effects).every(e=>e.status==='measured')&&
    Object.values(c.policies).every(p=>p.qualified&&p.trend==='decreasing'&&
      p.common.strict.flat().every(r=>r.status==='pass'&&r.loadStatus==='pass'));
}

// 조합 하나씩 검산한 뒤 표본을 해제해 144행 전체를 한꺼번에 메모리에 두지 않는다.
export function policyGroup(rows,comparison=policyRows(rows)){
  const {worker,conditionKey,deviceId,modelId,airFromDeg}=rows[0]??{};
  const group=modelId+'/'+airFromDeg;
  const parts={car:['mirror','spoiler'],plane:['fairing','pylon']}[modelId];
  const protocol=parts&&rows.length===36&&rows.every(r=>{
    const a=r.protocol;
    return r.modelId===modelId&&r.airFromDeg===airFromDeg&&a?.reD===30&&a.uLat===.065&&
      a.baseD===16&&a.collision==='bgk'&&a.backend==='webgpu'&&a.geometry==='detail'&&a.blockMode==='tiles'&&
      Array.isArray(a.enabledParts)&&a.enabledParts.slice().sort().join(',')===parts.join(',')&&
      r.applied?.audit==='full'&&r.applied.support==='cells'&&r.applied.shiftCells===0&&
      r.applied.refinement===('BD'.includes(r.requestedPolicy)?'protected':'geometry')&&
      r.applied.expand==='CD'.includes(r.requestedPolicy)&&
      r.samples?.length>0&&r.samples.every(p=>p.d===r.d)&&
      r.allocation?.peakGpuBytes>0&&r.allocation.peakGpuBytes<=768*2**20&&
      r.allocation.hostPlanBytes>0&&r.allocation.hostPlanBytes<=768*2**20;
  });
  const status=!protocol||comparison.status!=='diagnostic'?'incomparable':policyPassed(comparison)?'pass':'fail';
  return {group,worker,conditionKey,deviceId,count:rows.length,status,passed:status==='pass',
    reason:!protocol?'정식 형상·배치·예산 근거 부족':comparison.reason};
}

export function fullPolicyReport(groups){
  const ids=new Set(['car/45','car/270','plane/45','plane/270']);
  const complete=groups.length===4&&groups.every(r=>ids.delete(r.group)&&r.count===36&&r.worker&&
    r.worker===groups[0].worker&&r.deviceId&&r.deviceId===groups[0].deviceId&&['fail','pass'].includes(r.status));
  const status=!complete?'incomparable':groups.every(r=>r.status==='pass')?'pass':'fail';
  return {status,count:groups.reduce((sum,r)=>sum+r.count,0),groups};
}

export function authorizeWallTiming(decision,run,proof){
  if(!decision.qualified)return decision;
  const match=proof?.passed===true&&['worker','deviceId','conditionKey'].every(k=>run?.[k]&&run[k]===proof[k]);
  return match?decision:{qualified:false,reason:'동일 빌드·장치·조건의 전체 정책 판정 필요'};
}

// B와 D가 공유하는 예비 해의 선택 타일 예산이 중간에 줄었는지 확인한다.
export function budgetRetry(rows){
  return rows.some(r=>r.pressure?.budgetAttempts?.length&&rows.some(other=>
    other.d===r.d&&['B','D'].includes(other.requestedPolicy)&&other.planId!==r.planId));
}
