// 국소 벽면 격자의 인접 쌍과 모든 반복의 공통 마스크 추세를 분리한다.
const skip=reason=>({status:'incomparable',reason});
function samePoint(a,b){
  if(!a&&!b)return true;
  return a?.length===3&&b?.length===3&&a.every((v,i)=>Number.isFinite(v)&&v===b[i]);
}
const counter=()=>({areaD2:0,commonAreaD2:0,absolute:0,count:0,signed:0,diffs:[],peak:null});
function add(s,{id,pointD,areaD2},deltaCp){
  s.commonAreaD2+=areaD2;
  s.absolute+=areaD2*Math.abs(deltaCp);
  s.signed+=areaD2*deltaCp;
  s.count++;
  s.diffs.push([Math.abs(deltaCp),areaD2]);
  if(!s.peak||Math.abs(deltaCp)>Math.abs(s.peak.deltaCp))s.peak={id,pointD,deltaCp};
}
function finish(s){
  s.mae=s.commonAreaD2?s.absolute/s.commonAreaD2:null;
  s.bias=s.commonAreaD2?s.signed/s.commonAreaD2:null;
  s.p95=null;
  let cumulative=0;
  for(const [value,area] of s.diffs.sort((a,b)=>a[0]-b[0])){
    cumulative+=area;
    if(cumulative>=.95*s.commonAreaD2){s.p95=value;break;}
  }
  delete s.diffs;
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
    if(!y||x.side!==y.side||x.partId!==y.partId||x.areaD2!==y.areaD2||!samePoint(x.pointD,y.pointD))return skip('표본 구성 불일치');
    const part=byPart[x.partId]??=counter();
    const area=x.areaD2;
    all.areaD2+=area;
    part.areaD2+=area;
    if(x.d&&y.d&&y.d<x.d)return skip('기존 벽 소유 해상도 감소');
    if(!x.valid||!y.valid||mask&&!mask.has(id))continue;
    const key=x.d+'→'+y.d;
    transitions[key]=(transitions[key]??0)+area;
    const group=y.d===x.d?unchanged:refined;
    group.areaD2+=area;
    for(const s of [all,part,group])add(s,x,y.cp-x.cp);
  }
  finish(all);
  for(const s of Object.values(byPart)){
    finish(s);
    s.contribution=all.absolute?s.absolute/all.absolute:null;
  }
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
  const r=policyMask({A:reference,B:trial});
  return r.mae?{...r,baseline:r.mae.A,candidate:r.mae.B}:r;
}

// 각 반복은 [64,128,256] 또는 [128,256,512]이며 같은 비교 키와 노출 표본을 쓴다.
export function wallSeries(trials,commonIds){
  const runs=trials.map(rows=>rows.map(prepare));
  const comparisons=runs.map(rows=>rows.slice(1).map((r,i)=>measure(rows[i],r)));
  const incomplete=(reason,common)=>({...skip(reason),comparisons,common,trend:'incomparable'});
  if(runs.length!==3||runs.some(rows=>rows.length!==3))return incomplete('세 격자와 독립 반복 세 번 필요');
  const invalid=comparisons.flat().find(s=>s.status==='incomparable');
  if(invalid)return incomplete(invalid.reason);
  const base=runs[0][0];
  const mask=new Set(commonIds??base.index.keys());
  for(const rows of runs){
    if(rows[0].d!==base.d||rows[0].timeD!==base.timeD||rows[0].conditionKey!==base.conditionKey)
      return incomplete('반복 조건 불일치');
    for(const [id,p] of base.index){
      const q=rows[0].index.get(id);
      if(!q||p.side!==q.side||p.partId!==q.partId||p.areaD2!==q.areaD2||!samePoint(p.pointD,q.pointD))return incomplete('반복 표본 구성 불일치');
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


// 화면에서 보관한 2~4개 정책에 같은 유효 면적을 적용한다.
export function policyMask(sets){
  const ids=Object.keys(sets),base=sets.A;
  if(!base?.length||ids.length<2)return skip('기준과 후보 표본 필요');
  const indices=ids.map(k=>new Map(sets[k].map(p=>[p.id,p])));
  if(indices.some((m,i)=>m.size!==base.length||m.size!==sets[ids[i]].length))return skip('표본 수 또는 중복 ID 오류');
  const byPart=Object.create(null),commonIds=[];
  const metrics=Object.fromEntries(ids.map(k=>[k,{...counter(),byPart:Object.create(null)}]));
  let area=0,total=0,count=0;
  for(const {id,side,partId,areaD2:w,pointD} of base){
    const rows=indices.map(m=>m.get(id));
    if(id==null||!partId||side==null||!Number.isFinite(w)||w<=0||
        rows.some(p=>!p||p.side!==side||p.partId!==partId||p.areaD2!==w||!samePoint(pointD,p.pointD)))return skip('표본 구성 불일치');
    const part=byPart[partId]??={area:0,total:0};
    total+=w;
    part.total+=w;
    if(!rows.every(p=>Number.isFinite(p.deltaCp)))continue;
    area+=w;
    part.area+=w;
    count++;
    commonIds.push(id);
    rows.forEach((p,i)=>{
      const m=metrics[ids[i]];
      add(m,p,p.deltaCp);
      add(m.byPart[partId]??=counter(),p,p.deltaCp);
    });
  }
  const coverage=area/total;
  for(const p of Object.values(byPart))p.coverage=p.area/p.total;
  const result={coverage,byPart,count,area,total};
  if(!Number.isFinite(coverage)||coverage<.95||Object.values(byPart).some(p=>p.coverage<.9))
    return {...skip('교집합 면적 부족'),...result};
  for(const m of Object.values(metrics)){
    m.areaD2=total;
    finish(m);
    for(const [id,p] of Object.entries(m.byPart)){
      p.areaD2=byPart[id].total;
      p.contribution=m.absolute?p.absolute/m.absolute:null;
      finish(p);
    }
  }
  return {status:'diagnostic',...result,commonIds,metrics,mae:Object.fromEntries(ids.map(k=>[k,metrics[k].mae]))};
}

// 세 격자와 세 반복을 통틀어 모든 정책에서 유효한 표본만 남긴다.
export function policyMatrix(sets){
  const ids=['A','B','C','D'];
  const base=sets.A?.[0]?.[0];
  if(!base?.samples?.length)return skip('기준 표본 누락');
  const mask=new Set(base.samples.map(p=>p.id));
  const tracked=base.requestedPolicy!=null;
  let pilotId;
  for(const id of ids){
    const runs=sets[id],twin=sets['AC'.includes(id)?'A':'B'];
    if(runs?.length!==3||runs.some(rows=>rows.length!==3))return skip(id+' 세 격자 × 세 반복 필요');
    for(const rows of runs)for(const [i,r] of rows.entries()){
      if(tracked){
        if(r.requestedPolicy!==id||!Number.isInteger(r.planEpoch)||r.planEpoch<0||
          ![r.movedTiles,r.extendedRows].every(v=>Number.isSafeInteger(v)&&v>=0))
          return skip(id+' 적용 증거 누락');
        if('BD'.includes(id)&&i>0){
          if(!r.pilotId||pilotId&&pilotId!==r.pilotId||!Number.isInteger(r.pilotEpoch)||r.pilotEpoch>=r.planEpoch)
            return skip(id+' 예비 해 불일치');
          pilotId=r.pilotId;
        }
      }
      if(!r.planId||r.planId!==twin[0][i].planId)return skip('동일 배치 재실행 필요 · '+id);
      if(r.conditionKey!==base.conditionKey||r.timeD!==base.timeD||r.d!==[64,128,256][i])
        return skip('정책 조건 또는 시각 불일치');
      const row=prepare(r);
      if(!row||row.index.size!==base.samples.length)return skip(id+' 미수렴 또는 표본 중복·누락');
      for(const p of base.samples){
        const q=row.index.get(p.id);
        if(!q||q.partId!==p.partId||q.side!==p.side||q.areaD2!==p.areaD2||!samePoint(p.pointD,q.pointD)||tracked&&!p.pointD)return skip('정책 표본 구성 불일치');
        if(!q.valid)mask.delete(p.id);
      }
    }
  }
  const policies={};
  for(const id of ids){
    const study=policies[id]=wallSeries(sets[id],mask);
    if(study.status==='incomparable')return {...skip(id+' · '+study.reason),policies};
    study.qualified=study.status==='pass'&&study.comparisons.every(pair=>pair[1].loadStatus==='pass')&&
      study.common.strict.every(pair=>pair[1].status==='pass');
  }
  const effects={};
  for(const [target,source,field] of [['C','A','extendedRows'],['D','B','extendedRows'],['B','A','movedTiles'],['D','C','movedTiles']]){
    const changes=sets[target].map((rows,j)=>rows.map((r,i)=>
      field==='movedTiles'&&r.planId===sets[source][j][i].planId?0:r[field]??0));
    const measured=tracked&&changes.every(rows=>rows.some(n=>n>0));
    const mae=policies[target].common.strict.map((pairs,j)=>pairs.map((r,i)=>r.mae-policies[source].common.strict[j][i].mae));
    effects[target+'-'+source]={changes,status:measured?'measured':'unconfirmed',mae:measured?mae:null};
  }
  return {status:'diagnostic',policies,effects,coverage:policies.A.common.coverage,count:mask.size,commonIds:[...mask]};
}

// 방금 계산한 격자에서 실제로 적용된 두 변경을 별도로 기록한다.
export function wallApplication(study,planId,pressure,provisional,summary,stable){
  const protect=study.refinement==='protected';
  const candidate=study.support==='physical'?'physical':!protect&&study.refinement!=='geometry'?study.refinement:null;
  const requestedPolicy=candidate??(protect?(study.expand?'D':'B'):(study.expand?'C':'A'));
  const extendedRows=Object.values(summary.byPart).reduce((n,p)=>n+(p.expanded??0),0);
  const movedTiles=pressure?.selected??0;
  const appliedPolicy=candidate??(movedTiles?(extendedRows?'D':'B'):(extendedRows?'C':'A'));
  const skipReason=!stable?'unconverged':protect&&!provisional?'no-pilot':
    protect&&provisional.noCandidates?'no-candidates':protect&&!movedTiles?'no-tile-change':study.expand&&!extendedRows?'no-extension':null;
  return {requestedPolicy,appliedPolicy,pilotId:provisional?.pilotId??null,pilotEpoch:provisional?.planEpoch??null,
    wallPlanId:planId,eligibleTiles:pressure?.candidates??0,movedTiles,extendedRows,skipReason};
}
