// 국소 벽면 격자의 인접 쌍과 모든 반복의 공통 마스크 추세를 분리한다.
const skip=reason=>({status:'incomparable',reason});
const counter=()=>({areaD2:0,commonAreaD2:0,absolute:0,count:0});
function finish(s){
  s.mae=s.commonAreaD2?s.absolute/s.commonAreaD2:null;
  s.coverage=s.areaD2?s.commonAreaD2/s.areaD2:0;
  return s;
}

function prepare(row){
  if(!row?.stable||!row.conditionKey||!Number.isFinite(row.timeD)||!row.samples?.length||
      !Array.isArray(row.samples)||![64,128,256,512].includes(row.d))return null;
  const index=new Map();
  for(const p of row.samples){
    if(p?.id==null||!p.partId||p.side==null||index.has(p.id)||!Number.isFinite(p.areaD2)||p.areaD2<=0||
       p.valid&&(!Number.isFinite(p.cp)||![16,32,64,128,256,512].includes(p.d)||p.d>row.d))return null;
    index.set(p.id,p);
  }
  return {...row,index};
}

function measure(a,b,mask){
  if(!a||!b||b.d!==2*a.d||a.timeD!==b.timeD||a.conditionKey!==b.conditionKey||a.index.size!==b.index.size)
    return skip('격자·조건·시각 불일치 또는 미수렴');
  if((a.planEpoch!=null||b.planEpoch!=null)&&(!Number.isInteger(a.planEpoch)||a.planEpoch<0||
      !Number.isInteger(b.planEpoch)||b.planEpoch<=a.planEpoch))return skip('격자 세대 역전 또는 누락');
  const all=counter(),byPart=Object.create(null),transitions=Object.create(null);
  const refined=counter(),unchanged=counter();
  for(const [id,x] of a.index){
    const y=b.index.get(id);
    if(!y||x.side!==y.side||x.partId!==y.partId||x.areaD2!==y.areaD2)return skip('표본 구성 불일치');
    const part=byPart[x.partId]??=counter();
    const area=x.areaD2;
    all.areaD2+=area;
    part.areaD2+=area;
    if(!x.valid||!y.valid||mask&&!mask.has(id))continue;
    if(y.d<x.d)return skip('기존 벽 소유 해상도 감소');
    const key=x.d+'→'+y.d;
    transitions[key]=(transitions[key]??0)+area;
    const group=y.d===x.d?unchanged:refined;
    group.areaD2+=area;
    for(const s of [all,part,group]){
      s.commonAreaD2+=area;
      s.absolute+=area*Math.abs(y.cp-x.cp);
      s.count++;
    }
  }
  finish(all);
  for(const s of Object.values(byPart))finish(s);
  const missing=Object.keys(byPart).filter(k=>byPart[k].coverage<.9);
  const reason=missing.length?'부품 공통 면적 부족 · '+missing.join(', '):all.coverage<.95?'전체 공통 면적 부족':null;
  const loads=[a.Cd,b.Cd,a.Cl,b.Cl].every(Number.isFinite);
  const deltaCd=loads?b.Cd-a.Cd:null,deltaCl=loads?b.Cl-a.Cl:null;
  const loadStatus=!loads?'incomparable':Math.abs(deltaCd)<=Math.max(.001,.01*Math.abs(b.Cd))&&Math.abs(deltaCl)<=.0005?'pass':'fail';
  return {...all,fromD:a.d,toD:b.d,byPart,transitions,refined:finish(refined),unchanged:finish(unchanged),
    status:reason?'incomparable':all.mae<=.01?'pass':'fail',reason,deltaCd,deltaCl,loadStatus};
}

export function wallPair(coarse,fine){
  return measure(prepare(coarse),prepare(fine));
}

// 동일한 표본의 네 벽면 결과가 모두 유효한 부분만 두 정책의 MAE 분모에 포함한다.
export function policyIntersection(reference,trial) {
  const remaining=new Map(reference.map(p=>[p.id,p]));
  if(remaining.size!==reference.length||trial.length!==remaining.size)return skip('표본 집합 불일치');
  const parts=new Map();
  let total=0,area=0,a=0,b=0;
  for(const p of trial){
    const q=remaining.get(p.id);
    if(!q||q.side!==p.side||q.partId!==p.partId||q.areaD2!==p.areaD2||!(p.areaD2>0&&Number.isFinite(p.areaD2)))
      return skip('표본 구성 불일치');
    remaining.delete(p.id);
    if(!parts.has(p.partId))parts.set(p.partId,{area:0,total:0});
    const part=parts.get(p.partId);
    total+=p.areaD2;
    part.total+=p.areaD2;
    if(!Number.isFinite(q.deltaCp)||!Number.isFinite(p.deltaCp))continue;
    area+=p.areaD2;
    part.area+=p.areaD2;
    a+=p.areaD2*Math.abs(q.deltaCp);
    b+=p.areaD2*Math.abs(p.deltaCp);
  }
  const coverage=total?area/total:0;
  if(coverage<.95||[...parts.values()].some(p=>p.area/p.total<.9))return {...skip('교집합 면적 부족'),coverage};
  return {status:'diagnostic',coverage,baseline:a/area,candidate:b/area};
}

// 각 반복은 [64,128,256] 또는 [128,256,512]이며 같은 비교 키와 노출 표본을 쓴다.
export function wallSeries(trials){
  const runs=trials.map(rows=>rows.map(prepare));
  const comparisons=runs.map(rows=>rows.slice(1).map((r,i)=>measure(rows[i],r)));
  const incomplete=(reason,common)=>({...skip(reason),comparisons,common,trend:'incomparable'});
  if(runs.length!==3||runs.some(rows=>rows.length!==3))return incomplete('세 격자와 독립 반복 세 번 필요');
  const invalid=comparisons.flat().find(s=>s.status==='incomparable');
  if(invalid)return incomplete(invalid.reason);
  const base=runs[0][0];
  const mask=new Set(base.index.keys());
  for(const rows of runs){
    if(rows[0].d!==base.d||rows[0].timeD!==base.timeD||rows[0].conditionKey!==base.conditionKey)
      return incomplete('반복 조건 불일치');
    for(const [id,p] of base.index){
      const q=rows[0].index.get(id);
      if(!q||p.side!==q.side||p.partId!==q.partId||p.areaD2!==q.areaD2)return incomplete('반복 표본 구성 불일치');
      if(rows.some(r=>!r.index.get(id).valid))mask.delete(id);
    }
  }
  const strict=runs.map(([a,b,c])=>[measure(a,b,mask),measure(b,c,mask)]);
  const {coverage,commonAreaD2,count}=strict[0][0];
  const common={coverage,commonAreaD2,count,strict};
  if(strict[0][0].status==='incomparable')return incomplete(strict[0][0].reason,common);
  const before=strict.map(r=>r[0].mae),after=strict.map(r=>r[1].mae);
  const trend=Math.max(...after)<Math.min(...before)?'decreasing':
    Math.min(...after)>Math.max(...before)?'increasing':'overlap';
  const status=comparisons.every(r=>r[1].status==='pass')?'pass':'fail';
  return {comparisons,common,status,trend,before,after};
}
