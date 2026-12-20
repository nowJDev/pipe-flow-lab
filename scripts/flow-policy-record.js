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
