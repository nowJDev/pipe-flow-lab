// 실험 묶음의 실제 측정값으로 P48~P79의 필수 조건을 다시 검사한다.
import {policyGroup,fullPolicyReport} from './flow-policy-record.js';
import {buildReference,checkReference,compareExperimentSeries} from '../src/simulation/flow/reference-cases.js';
import {auditDfgGrade} from '../src/simulation/flow/validation.js';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {solvePipe} from '../src/simulation/pipe/transport.js';

const skip=reason=>({status:'incomparable',reason});
const grade=(pass,fields={})=>({...fields,status:pass?'pass':'fail'});
const finite=Number.isFinite;
const positive=x=>finite(x)&&x>0;
const residual=x=>finite(x)&&x>=0;
const label=x=>typeof x==='string'&&x.trim();
const span=x=>Math.max(...x)-Math.min(...x);
const one=(list,match)=>list.filter(match).length===1?list.find(match):undefined;
const combine=rows=>{
  const failed=[],missing=[];
  for(const [id,r] of Object.entries(rows)){
    if(r.status==='fail')failed.push(id);
    else if(r.status!=='pass')missing.push(id);
  }
  return {status:failed.length?'fail':missing.length?'incomparable':'pass',failed,missing,results:rows};
};

function checkSweep(stats){
  const {target,checked,unresolved,penetrations}=stats;
  if(![target,checked,unresolved,penetrations].every(x=>Number.isSafeInteger(x)&&x>=0)||!target||
    checked>target)return skip('전수 충돌 구간 및 판정 누락');
  return grade(checked===target&&!unresolved&&!penetrations,{target,checked,unresolved,penetrations});
}

export function purposeReport(group,transferReport){
  const legacy=transferReport(group);
  if(!legacy.n)return skip(legacy.reason??'실행 가능 쌍 없음');
  const eligible=group.rows.filter(r=>['passed','failed','untested'].includes(r.status));
  const efficiency=[];
  let passed=0,auditFailures=0,missing=0;
  for(const r of eligible){
    const p=r.purpose,audit=checkSweep(r.continuous??{});
    if(audit.status==='fail')auditFailures++;
    if(!positive(r.initialMl)||!residual(p?.usefulMl)||p.usefulMl>r.initialMl+1e-7||
       !residual(p.efficiency)||Math.abs(p.efficiency-p.usefulMl/r.initialMl)>1e-7||
       !['pass','fail'].includes(p.status)||audit.status==='incomparable'){missing++;continue;}
    const amounts=[r.receivedMl,r.remainingMl,r.airMl,r.trayMl];
    const safe=amounts.every(residual)&&Math.abs(amounts.reduce((a,b)=>a+b)-r.initialMl)<1e-7&&
      r.returned===true&&r.leaks===0&&r.residual===0&&positive(r.time)&&r.time<=9&&r.steps>0;
    if(p.status==='pass'&&p.usefulMl>=r.initialMl-1e-7&&safe&&audit.status==='pass')passed++;
    efficiency.push(p.efficiency);
  }
  efficiency.sort((a,b)=>a-b);
  const {n}=legacy,m=efficiency.length;
  const count=Math.ceil(.95*n);
  return {status:auditFailures?'fail':missing||legacy.counts.untested?'incomparable':
    passed>=count&&legacy.status==='pass'?'pass':'fail',n,missing,legacy,passed,count,auditFailures,
    firstTarget:Math.ceil(.9*n),efficiency:{measured:m,min:efficiency[0]??null,
      p05:efficiency[Math.ceil(.05*m)-1]??null,median:m?(efficiency[(m-1)>>1]+efficiency[m>>1])/2:null}};
}

function checkTransfers(groups,transferReport){
  if(!Array.isArray(groups)||groups.length!==16)return skip('정책 2개 × 간격 2개 × 요청량 4개 필요');
  const results={};
  for(const mm of [5,4])for(const fill of [1,10,100,150]){
    const find=mode=>one(groups,g=>(g.policy??g.mode)===mode&&g.mm===mm&&g.fill===fill);
    const a=find('baseline'),b=find('candidate');
    if(!a||!b||a.rows.length!==784||b.rows.length!==784)return skip('이송 조건 또는 쌍 수 불일치');
    if(a.rows.some((r,i)=>r.initialMl!==b.rows[i].initialMl||r.id!==b.rows[i].id))return skip('비교 쌍의 실제 초기량 불일치');
    for(const g of [a,b]){
      const policy=g.policy??g.mode;
      if(g.rows.some(r=>r.caseKey!==['v1',r.a,r.b,mm,fill,policy,17,'cpu'].join('/')))
        return skip('이송 형상·정책·시드·장치 키 불일치');
      results[[mm,fill,policy].join('/')]=purposeReport(g,transferReport);
    }
  }
  return combine(results);
}

function checkSupply(groups,supplyReport){
  if(!Array.isArray(groups)||groups.length!==4)return skip('급수 조건 4개 필요');
  const results={};
  for(const mm of [4,5])for(const device of ['resident','auto']){
    const g=one(groups,x=>x.mm===mm&&x.device===device);
    if(!g||!label(g.worker)||g.worker!==groups[0].worker||g.rows.some(r=>
      r.request?.worker!==g.worker||r.backend!=='WebGPU 상주'||r.kind==='real'&&
      (!positive(r.approvedAtMs)||!positive(r.appliedAtMs)||!residual(r.elapsedMs)||
       Math.abs((r.approvedAtMs-r.appliedAtMs)-r.elapsedMs)>.001)))return skip('급수 적용 시각·장치·Worker 불일치');
    results[mm+'/'+device]=supplyReport(g);
  }
  return combine(results);
}

function checkCylinder(groups){
  if(groups.length!==2)return skip('정밀 및 최종 두 계열 필요');
  const results={};
  for(const profile of ['precision','target']){
    const group=one(groups,g=>g.profile===profile),solver=group?.result?.applied?.solver;
    if(!solver||solver.probeRule!=='both'||solver.uLat!==.02)return skip('원통 결합 탐침 조건 누락');
    results[profile]=auditDfgGrade(group.result.rows,profile,solver,dfg);
  }
  return combine(results);
}

export function checkSST(solution,turbulent=true){
  const w=solution.history?.slice(-10),y=solution.yPlus;
  const keys=turbulent?['momentum','continuity','k','omega']:['momentum','continuity'];
  if(w?.length!==10||!w.every((r,i)=>Number.isSafeInteger(r.step)&&r.step>0&&(!i||r.step===w[i-1].step+1)&&
     [r.Cd,r.Cl].every(finite)&&residual(r.imbalance)&&keys.every(k=>residual(r.relative?.[k])))||
     turbulent&&(!y?.length||!y.every(finite)))return skip('연속 열 구간, 잔차 또는 y⁺ 자료 누락');
  const peaks=Object.fromEntries(keys.map(k=>[k,Math.max(...w.map(r=>r.relative[k]))]));
  const imbalance=Math.max(...w.map(r=>r.imbalance));
  return grade(Object.values(peaks).every(x=>x<=1e-5)&&imbalance<=.0005&&
    (!turbulent||y.every(x=>x>0&&x<=1))&&w.every(r=>r.stable===true)&&
    ['Cd','Cl'].every(k=>span(w.map(r=>r[k]))<=.0005),{peaks,imbalance});
}

function checkMG(data){
  const cases=data.rows.filter(r=>!r.meshId.includes('2x192x2'));
  const sizes=[4,8,16];
  const expected=['channel-4x4x2-1x1x1','channel-4x8x2-1x1x1','plate-4x8x2-1x1x1','plate-4x12x2-1x1x1',
    'plate-4x6x6-1x1x1-sides','channel-4x4x2-1x1x1','channel-4x8x2-1x1x1'];
  if(cases.length!==7||new Set(cases.map(r=>r.id)).size!==7||
      !expected.every((s,i)=>one(cases,r=>r.meshId===s&&r.options.turbulent===(i>=2)))||data.manufactured?.length!==3||
      !data.manufactured.every((r,i)=>r.n===sizes[i]&&positive(r.error)))return skip('제조해와 저속 7개 사례 필요');
  const checks={manufactured:grade(data.manufactured.slice(1).every((r,i)=>data.manufactured[i].error/r.error>3.9))};
  for(const row of cases){
    const c=row.cpu;
    const used=c.history?.length&&c.history.every(({pressure:p})=>p?.method==='multigrid'&&
      (p.residuals?.length>=2||p.residuals?.length===1&&p.residuals[0]===0)&&p.residuals.every(residual)&&p.residuals.at(-1)<=p.residuals[0]);
    checks[row.id]=used?checkSST(c,row.options.turbulent!==false):skip('다중격자 보정 이력 누락 또는 대체');
  }
  return combine(checks);
}

function checkResident(rows){
  const keys=['massFlux','wallShearPa','yPlus'];
  if(!rows.length||new Set(rows.map(r=>r.id)).size!==rows.length||!rows.every(r=>r.gpu?.backend==='hybrid-webgpu-f32'&&
     r.resident?.backend==='resident-webgpu-f32'))return skip('동일 사례 CPU·혼합·상주 전 경로 필요');
  const runs={};
  for(const {cpu,gpu,resident,id,options} of rows){
    const checks=[cpu,gpu,resident].map(s=>checkSST(s,options.turbulent!==false));
    if(checks.some(c=>c.status==='incomparable'))return skip('세 경로의 수렴 이력 누락');
    let peak=0;
    for(const other of [gpu,resident]){
      for(const k of keys){
        const a=cpu[k],b=other[k];
        if(!a?.length||a.length!==b?.length||!a.every(finite)||!b.every(finite))return skip('면별 배열 불일치');
        const scale=a.reduce((m,x)=>Math.max(m,Math.abs(x)),1e-20);
        peak=a.reduce((m,x,i)=>Math.max(m,Math.abs(x-b[i])/scale),peak);
      }
      for(const k of ['Cd','Cl'])peak=Math.max(peak,Math.abs(cpu.loads[k]-other.loads[k]));
    }
    runs[id]=grade(peak<=1e-4&&checks.every(c=>c.status==='pass'),{peak});
  }
  return combine(runs);
}

function checkMesh(rows){
  if(rows.length!==3||new Set(rows.map(r=>r.meshId)).size!==3||rows.some(r=>!label(r.meshId)||
     !positive(r.wallDistance)||!positive(r.nonOrthogonality)||!residual(r.skewness)||!Array.isArray(r.invalidIds)||
     !residual(r.fluxError)||!residual(r.massError)||!r.yPlus?.length||!r.yPlus.every(finite)))return skip('비직교 3격자·벽 거리·오차 필요');
  return grade(rows.every((r,i)=>!r.invalidIds.length&&r.nonOrthogonality<=60&&r.skewness<=.5&&r.yPlus.every(v=>v>0&&v<=1)&&r.massError<=.0005&&
    (!i||r.fluxError<rows[i-1].fluxError)));
}

function checkExternal(data){
  const results={};
  for(const id of ['ahmed25','naca0012']){
    const item=one(data,x=>x.caseId===id);
    const r=compareExperimentSeries(checkReference(id,buildReference(id)),item?.experiment,item?.series);
    results[id]={status:r.physicalStatus,reason:r.reason,metrics:r.metrics};
  }
  return combine(results);
}

function checkPipe({segments,inlet,fluid}){
  const {balance,losses,stations,reason}=solvePipe(segments,inlet,fluid);
  if(reason||!balance||!finite(balance.heatW))return skip(reason??'열수지 누락');
  const last=stations.at(-1);
  return grade(Math.abs(balance.pressurePa)<1e-6&&Math.abs(balance.heatW)<1e-6&&
    Math.abs(inlet.pressurePa-last.pressurePa-losses.heightPa-losses.totalPa)<1e-6,{balance});
}

function checkDevices(rows,version){
  const results={};
  for(const environment of ['local','pages'])for(const kind of ['integrated','discrete','hidden','cpu']){
    const r=one(rows,x=>!x.strip&&x.environment===environment&&x.kind===kind);
    const key=environment+'/'+kind,hardware=['integrated','discrete'].includes(kind);
    if(!r||r.codeVersion!==version||r.interrupted||r.requestedDevice!==(kind==='cpu'?'cpu':'auto')||!positive(r.initMs)||!positive(r.p95)||!positive(r.throughput)||
       !Number.isSafeInteger(r.losses)||!Number.isSafeInteger(r.recoveries)||!positive(r.durationMs)||
       hardware&&(r.hardware!==kind||r.probe?.status!=='pass'||!positive(r.probe.allocatedBytes)||r.durationMs<1800000)){
      results[key]=skip('실기기·관측 시간·버전·처리량 근거 부족');continue;
    }
    results[key]=grade(r.residual===0&&r.mm===5&&r.losses===r.recoveries&&
      (hardware||/CPU/i.test(r.appliedDevice))&&(kind!=='hidden'||r.probe?.status==='unavailable'));
  }
  return combine(results);
}

// 필수 사례는 실행 자료에서 추정하지 않는다. 미달과 미확정이 함께 있으면 둘 다 남긴다.
export function auditRuns({codeVersion,runs},supplyReport,transferReport,policyEvidence){
  const checks={
    P48:g=>checkSupply(g,supplyReport),P54:checkSweep,P64:g=>checkTransfers(g,transferReport),
    P65:checkCylinder,P72:rows=>!policyEvidence&&rows.length!==144?skip('144행 필요'):fullPolicyReport(policyEvidence??['car','plane'].flatMap(model=>[45,270].map(angle=>
      policyGroup(rows.filter(r=>r.modelId===model&&r.airFromDeg===angle))))),
    P73:checkMG,P74:d=>checkSST(one(d.rows,r=>r.meshId.includes('2x192x2')).cpu),
    P75:d=>checkResident(d.rows),P76:checkMesh,P77:checkExternal,P78:checkPipe,P79:d=>checkDevices(d,codeVersion)
  };
  if(!Array.isArray(runs)||!label(codeVersion))return skip('코드 버전 또는 실행 목록 없음');
  const results={};
  for(const [id,check] of Object.entries(checks)){
    const r=one(runs,x=>x?.caseId===id);
    if(!r||!label(r.runId)||runs.filter(x=>x?.runId===r.runId).length!==1||r.warmup!==false||r.schemaVersion!==4||
       r.codeVersion!==codeVersion||r.data==null||r.data.codeVersion!=null&&r.data.codeVersion!==codeVersion){
      results[id]=skip('실행 누락·중복·예열 또는 버전 불일치');continue;
    }
    try{
      results[id]={...check(r.data),runId:r.runId};
    }catch{
      results[id]=skip('필수 원자료 형식 또는 조건 불일치');
    }
  }
  return {schemaVersion:4,codeVersion,...combine(results)};
}
