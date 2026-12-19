// 첫 예열 쌍을 제외하고 동등한 고정 스텝 실행의 중앙값과 범위를 구한다.
export function pairedTiming(pairs){
  const valid=r=>r&&!r.failed&&!r.interrupted&&r.steps===2128&&r.ms>0&&Number.isFinite(r.ms)&&r.bytes>0;
  const rows=pairs.filter(p=>p.index>0&&p.equal&&valid(p.base)&&valid(p.candidate));
  if(!pairs.some(p=>p.index===0&&p.equal)||rows.length!==5||new Set(rows.map(p=>p.index)).size!==5)
    return {eligible:false,faster:false,reason:'예열 및 동등한 전체 실행 다섯 쌍 필요',count:rows.length};
  function stats(key){
    const ms=rows.map(p=>p[key].ms).sort((a,b)=>a-b);
    return {median:ms[2],min:ms[0],max:ms[4],bytes:Math.max(...rows.map(p=>p[key].bytes))};
  }
  const base=stats('base'),candidate=stats('candidate');
  const eligible=candidate.bytes<base.bytes&&candidate.median<=base.median*1.05;
  return {base,candidate,eligible,faster:candidate.max<base.min,count:5};
}
