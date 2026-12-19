// 기준해 오차와 공간 수렴 지수를 계산하고 조건 불일치와 수치 실패를 구분한다.
export function compareMetric(value,rule,unit=rule.unit,samples=1) {
  const {reference,tolerance,errorKind='absolute'}=rule;
  const row={...rule,errorKind,value:null,error:null};
  if(unit!==rule.unit || !Number.isFinite(reference) || !(Number.isFinite(tolerance)&&tolerance>=0)
    || !['absolute','relative'].includes(errorKind) || (errorKind==='relative' && Math.abs(reference)<1e-12))
    return {...row,status:'incomparable',reason:'단위 또는 기준값 불일치'};
  if(!Number.isFinite(value) || !(samples>0))
    return {...row,status:'fail',reason:'유효한 표본 없음'};
  const error=Math.abs(value-reference)/(errorKind==='relative'?Math.abs(reference):1);
  const ok=rule.strict?error<tolerance:error<=tolerance;
  return {...row,value,error,status:ok?'pass':'fail',reason:ok?undefined:'허용 오차 초과'};
}

export function verdict(metrics,{matched=true,converged=true}={}) {
  if(!matched||metrics.some(m=>m.status==='incomparable')) return 'incomparable';
  return converged&&metrics.length&&metrics.every(m=>m.status==='pass')?'pass':'fail';
}

export function gridConvergence(f,m,c,r=2,{local=false,matched=true,spread=0}={}) {
  const values=[f,m,c];
  const skip=reason=>({values,fine:null,reason});
  if(local||!matched||!values.every(Number.isFinite)||!(r>1&&Number.isFinite(r))) return skip('동일 조건의 균일 격자 세 개 필요');
  const a=m-f,b=c-m;
  if(a*b<=0 || Math.min(Math.abs(a),Math.abs(b))<=Math.max(spread,1e-12)) return skip('진동 또는 반복 편차 이내');
  const p=Math.log(Math.abs(b/a))/Math.log(r),rp=r**p;
  if(!(p>0) || Math.min(Math.abs(f),Math.abs(m),rp-1)<1e-12) return skip('수렴 차수 또는 분모 부적합');
  const fine=1.25*Math.abs(a/f)/(rp-1),coarse=1.25*Math.abs(b/m)/(rp-1);
  const ratio=coarse/(rp*fine);
  return {values,p,extrapolated:f-a/(rp-1),fine,coarse,ratio,asymptotic:ratio>=.9&&ratio<=1.1};
}
