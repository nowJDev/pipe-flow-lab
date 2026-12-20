// 첫 예열 쌍을 제외하고 동등한 고정 스텝 실행의 중앙값과 범위를 구한다.
export function pairedTiming(pairs,{wall=false}={}){
  const key=pairs[0]?.base?.key;
  const valid=r=>r&&r.worker===pairs[0]?.base?.worker&&r.conditionKey===pairs[0]?.base?.conditionKey&&
    !r.timing?.interrupted&&r.deviceId===pairs[0]?.base?.deviceId&&!r.failed&&!r.interrupted&&r.steps===2128&&r.ms>0&&Number.isFinite(r.ms)&&
    Number.isFinite(r.bytes)&&r.bytes>0&&(!wall||r.bytes<=768*2**20&&r.status==='converged'&&
      r.surfaceMode==='wall'&&key&&r.key===key);
  const rows=pairs.filter((p,i)=>p.index===i&&p.equal&&valid(p.base)&&valid(p.candidate)&&
    (!wall||p.wallEqual&&p.first===(i%2?'candidate':'base')));
  if(rows.length!==6||pairs.length!==6)
    return {eligible:false,faster:false,reason:'예열 및 동등한 전체 실행 다섯 쌍 필요',count:rows.filter(p=>p.index>0).length};
  rows.shift();
  function stats(key){
    const ms=rows.map(p=>p[key].ms).sort((a,b)=>a-b);
    return {median:ms[2],min:ms[0],max:ms[4],bytes:Math.max(...rows.map(p=>p[key].bytes))};
  }
  const base=stats('base'),candidate=stats('candidate');
  const eligible=candidate.bytes<base.bytes&&candidate.median<=base.median*1.05;
  return {base,candidate,eligible,faster:candidate.max<base.min,count:5,...(wall?{key}:{})};
}

// 렌더링 정점과 별개로 전체 물리 표본을 대조한다. 브라우저에서도 이 함수를 직접 실행한다.
export function wallMatch(a,b){
  const audited=r=>r?.mode==='wall'&&r.sampleVersion!=null&&r.gpu?.used&&r.gpu.audit==='full'&&
    Number.isFinite(r.gpu.maxCpError)&&r.gpu.maxCpError<=1e-4&&r.samples?.length>0;
  if(!audited(a)||!audited(b)||a.sampleVersion!==b.sampleVersion||a.samples.length!==b.samples.length)return false;
  const index=new Map(b.samples.map(p=>[p.id,p]));
  if(index.size!==b.samples.length)return false;
  let count=0;
  for(const p of a.samples){
    const q=index.get(p.id);
    if(!q||(p.pointD||q.pointD)&&(!p.pointD||!q.pointD||p.pointD.length!==3||q.pointD.length!==3||
      !p.pointD.every((x,i)=>Number.isFinite(x)&&x===q.pointD[i]))||p.partId!==q.partId||p.side!==q.side||p.areaD2!==q.areaD2||p.d!==q.d||p.valid!==q.valid)return false;
    index.delete(p.id);
    if(!p.valid)continue;
    if(!Number.isFinite(p.cp)||!Number.isFinite(q.cp)||Math.abs(p.cp-q.cp)>1e-5)return false;
    count++;
  }
  return count>0&&a.gpu.checked===count&&b.gpu.checked===count;
}

export function wallPolicy(summary,proof){
  if(!summary.key||summary.key!==proof?.key||proof.wallStatus!=='pass'||proof.loadStatus!=='pass')
    return {qualified:false,reason:'같은 조건의 벽면과 하중 목표 통과 필요'};
  if(!summary.faster)return {qualified:false,reason:'다섯 쌍의 시간 범위가 겹치거나 단축 미확인'};
  return {qualified:true,key:summary.key,reason:'반복 시간 단축'};
}
