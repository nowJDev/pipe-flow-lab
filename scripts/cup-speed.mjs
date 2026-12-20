// 방향별 브라우저 시험에서 마감 시각까지 승인한 수량과 실제 이송 구간을 집계한다.
import {allNames} from '../src/simulation/liquid/vessels.js';
import {displayStats} from '../src/simulation/liquid/validation.js';
import {compressionOK} from '../src/simulation/liquid/qualification.js';

const ids=Object.keys(allNames);
export const pairs=ids.flatMap(a=>ids.map(b=>a+'/'+b));
export function scenario(pair){
  const [a,b]=pair.split('/');
  return [a,b].includes('hourglass')?'sealed':a==='funnel'?'empty':b==='funnel'?'through':'store';
}
function rank(values,p=.5){
  if(!values.length)return null;
  return [...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
}

const netDrain=t=>(t.flows?.['B.drain']?.positive??0)-(t.flows?.['B.drain']?.negative??0);
const interrupted=x=>x.block||x.supply?.block||((x.supply?.unsentMl??0)!==0?'미공급':'');
export function gradeMotion(pair,supply,t){
  const failure={status:'failure'};
  if(!supply?.safe||interrupted(supply)||!(supply.ml>0)||!t?.safe||!(t.startMl>0)||t.block||!Number.isFinite(t.simS))return failure;
  if(t.simS>9+1e-7||t.returnMs==null&&t.simS>=9-1e-7)return {status:'late'};
  if(t.returnMs==null)return {status:'cutoff'};
  if(!t.home||!(t.returnMs>0))return failure;
  const received=scenario(pair)==='through'?netDrain(t.totals)-t.startDrain:t.totals.b-t.startB;
  const efficiency=received/t.startMl;
  if(!Number.isFinite(efficiency)||efficiency<=0||efficiency>1+1e-7)return failure;
  return {status:efficiency>=.99-1e-9?'ok':'partial',received,efficiency};
}

export function aggregate(samples,begin,windowMs,kind,frames=[],observedMs=windowMs){
  const before=samples.findLast(x=>x.received<=begin)??samples[0];
  if(!before||before.approved>begin||windowMs<=0)throw Error('명령 직전 표본 누락');
  const rows=samples.filter(x=>x.approved>begin&&x.approved<=begin+windowMs);
  const first=kind==='transfer'?rows.findIndex(x=>x.active===0):-1;
  const end=first<0?-1:rows.findIndex((x,i)=>i>first&&x.active==null);
  if(end>=0)rows.length=end+1;
  const last=rows.at(-1)??before;
  const returnMs=end>=0?last.approved-begin:null,elapsedMs=returnMs??windowMs;
  const ml=last.created-before.created,simS=last.time-before.time;
  const visible=rows.findLast(x=>x.received<=begin+elapsedMs);
  const since=fn=>{
    const s=rows.find(fn);
    return s?s.received-begin:null;
  };
  // 일반 상주 표본의 누수 카운터는 초기값이다. 속도 판정과 별도로 미측정을 명시한다.
  const observed=[before,...rows];
  const resident=x=>x.resident||x.backend==='WebGPU 상주';
  const leakMeasured=observed.every(x=>!resident(x)&&Number.isInteger(x.totals.leaks));
  const leaks=observed.find(x=>x.totals.leaks>0)?.totals.leaks??(leakMeasured?0:null);
  const peakCompression=observed.every(x=>Number.isFinite(x.compression))?Math.max(...observed.map(x=>x.compression)):null;
  const blocked=kind==='supply'&&observed.find(interrupted);
  const safe=rows.length>0&&simS>0&&!blocked&&observed.every(x=>x.backend===before.backend&&
    (x.totals.leaks===0||resident(x)&&x.totals.leaks===null)&&x.totals.residual===0&&!x.obstacle&&Number.isFinite(x.time+x.created)&&
    (x.compression===undefined||compressionOK(x.compression))&&
    (!x.supply||Math.abs(x.supply.requestedMl-x.supply.createdMl-x.supply.unsentMl-x.supply.remainderMl-(x.supply.heldMl??0))<1e-6));
  const switches=[];
  for(const [i,x] of rows.entries()){
    const prev=i?rows[i-1]:before;
    if(x.backend!==prev.backend)switches.push({stepMs:x.approved-begin,from:prev.backend,to:x.backend,reason:x.reason});
  }
  const home=returnMs!=null&&!!before.pose&&before.pose.every((x,i)=>Math.abs(x-last.pose[i])<1e-7);
  const display=frames.length?displayStats(frames,begin,elapsedMs):null;
  const water=rows.find(x=>x.created>before.created);
  // 6초 성적은 고정하고 연장 관찰 구간에서는 최초 승인 표본만 추가한다.
  const extended=kind==='supply'&&observedMs>windowMs?
    samples.filter(x=>x.approved>begin&&x.approved<=begin+observedMs):rows;
  const reached=extended.find(x=>x.created-before.created>=294-1e-8);
  const six=kind==='supply'&&extended.find(x=>x.time-before.time>=6-1e-7);
  const frame=water&&frames.find(f=>f.step>=water.step&&f.completedAtMs>=begin);
  const strict=kind==='supply'&&windowMs===6000&&display?
    safe&&!last.block&&!last.supply?.unsentMl&&display.basic&&!!reached&&reached.approved-begin<=6000&&simS>=5.88&&ml>=294&&ml<=306:null;
  return {safe,home,display,strict,elapsedMs,simS,pace:simS*1000/elapsedMs,ml,rate:ml*1000/elapsedMs,
    visibleMl:(visible??before).created-before.created,startMl:before.totals.a,returnMs,
    startB:before.totals.b,startAir:before.totals.air,startDrain:netDrain(before.totals),switches,
    ml3s:windowMs<3000?null:(rows.findLast(x=>x.approved<=begin+3000)??before).created-before.created,
    first294Ms:reached?reached.approved-begin:null,
    sim6:six?{elapsedMs:six.approved-begin,ml:six.created-before.created,simS:six.time-before.time}:null,
    firstDisplayMs:frame?frame.completedAtMs-begin:null,
    firstWaterMs:since(x=>x.created>before.created),firstAMs:since(x=>x.totals.a>before.totals.a),
    firstBMs:since(x=>x.totals.b>before.totals.b),activeMs:first<0?null:rows[first].approved-begin,
    peak:Math.max(before.n,...rows.map(x=>x.n)),p95:rank(rows.map(x=>x.ms),.95),
    appliedMs:last.applied>=begin?last.applied-begin:null,lastApprovedMs:last.approved-begin,
    block:blocked?interrupted(blocked):last.block,peakCompression,batch:last.batchCap??null,backend:last.backend,dt:last.dt,
    supply:last.supply,leakMeasured,totals:{...last.totals,leaks},stats:last.stats,attempts:last.attempts};
}

export function readRecords(text){
  const records=new Map();
  for(const line of text.split(/\r?\n/)){
    if(!line.trim())continue;
    const row=JSON.parse(line);
    if(!row.key||records.has(row.key))throw Error('누락되거나 중복된 조합 키');
    records.set(row.key,row);
  }
  return records;
}
export function summarize(rows,keys){
  const records=new Map(rows.map(row=>[row.key,row]));
  if(records.size!==rows.length||new Set(keys).size!==keys.length)throw Error('중복된 전수 시험 키');
  const summary={expected:keys.length,ok:0,missing:0,failed:0,pending:0};
  for(const key of keys){
    const row=records.get(key);
    if(!row)summary.missing++;
    else if(row.status==='ok'||row.status==='expected')summary.ok++;
    else if(row.status==='cutoff')summary.pending++;
    else summary.failed++;
  }
  return summary;
}

export function compare(base,next){
  if(!base.length||base.length!==next.length||[...base,...next].some(r=>!['ok','expected'].includes(r.status)))
    return {status:'unmatched'};
  const transfer=base[0].status==='ok';
  if([...base,...next].some(r=>r.status!==base[0].status||!Number.isFinite(r.supply?.rate)))return {status:'unmatched'};
  if(transfer&&[...base,...next].some(r=>!r.transfer?.returnMs||!Number.isFinite(r.transfer.startMl)||
    Math.abs(r.transfer.startMl-base[0].transfer.startMl)>1e-7))return {status:'unmatched'};
  const ratio=f=>rank(next.map(f))/rank(base.map(f));
  const supply=ratio(x=>x.supply.rate),pace=transfer?ratio(x=>x.transfer.pace):null;
  if(!Number.isFinite(supply)||supply<=0||transfer&&(!Number.isFinite(pace)||pace<=0))return {status:'unmatched'};
  return {supply,pace,status:Math.min(supply,pace??1)<.9?(base.length<5?'repeat':'regression'):'ok'};
}

export function qualify(rows){
  const passed=rows.filter(row=>row.supply?.strict===true).length;
  const qualified=rows.length===5&&passed>=3&&rows.every(row=>['ok','miss'].includes(row.status)&&row.supply?.safe);
  return {passed,qualified};
}
