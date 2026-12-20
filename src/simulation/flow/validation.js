// 기준해 오차와 공간 수렴 지수를 계산하고 조건 불일치와 수치 실패를 구분한다.
import {version as caseVersion} from './benchmarks.js';
import {windowMonitor,schedule} from './observation.js';
import {collisionRates} from './conditions.js';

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
  return {...row,value,error,margin:tolerance-error,status:ok?'pass':'fail',reason:ok?undefined:'허용 오차 초과'};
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
  if(!Number.isFinite(p+rp)||!(p>0) || Math.min(Math.abs(f),Math.abs(m),rp-1)<1e-12) return skip('수렴 차수 또는 분모 부적합');
  const fine=1.25*Math.abs(a/f)/(rp-1),coarse=1.25*Math.abs(b/m)/(rp-1);
  const ratio=coarse/(rp*fine);
  if(![fine,coarse,ratio,f-a/(rp-1)].every(Number.isFinite))return skip('수렴 지수 범위 초과');
  return {values,p,extrapolated:f-a/(rp-1),fine,coarse,ratio,asymptotic:ratio>=.9&&ratio<=1.1};
}

// 등급별 허용폭의 순서는 항력 상대값, 양력 절대값, 압력차 상대값, 유량 차이(%p)다.
export const criteriaVersion='2.0',schemaVersion='2.0';
const limits={legacy:[.05,.002,.05,.5],precision:[.01,.0005,.01,.1],target:[.005,.0002,.005,.05]};

const validTime=t=>Number.isFinite(t)&&t>=47.2&&t<=223.2&&Math.abs(t/.16-Math.round(t/.16))<=1e-8;
const validSpeed=(u,format,profile)=>[.02,.04].includes(u)||u===.01&&format==='4.0'&&profile!=='legacy';

export function dfgRequest(options={},backend) {
  const {profile='legacy',gridList=[10,20,40],stopT,repeats=1}=options;
  const format=options.schemaVersion??schemaVersion, extended=format==='3.0'||format==='4.0';
  if(!extended&&format!==schemaVersion||
     options.caseVersion!==undefined&&options.caseVersion!==caseVersion)throw Error('지원하지 않는 결과 형식 또는 기준 사례 버전');
  if(![1,3].includes(repeats)||options.criteriaVersion!==undefined&&options.criteriaVersion!==criteriaVersion)throw Error('판정 버전 또는 반복 횟수 불일치');
  const solver={lattice:'d3q19',collision:'bgk',lambda:3/16,storage:'mixed',accumulation:'plain',
    wallRule:'bfl',inletRule:'legacy',probeRule:'linear',uLat:.04,...(extended?{population:'raw',forceMode:'legacy'}:{}),...options.solver};
  const {lattice,collision,lambda,storage,accumulation,wallRule,inletRule,probeRule,uLat}=solver;
  const keys=['lattice','collision','lambda','storage','accumulation','wallRule','inletRule','probeRule','uLat','rates'];
  if(extended&&(!['raw','shifted'].includes(solver.population)||!['legacy','centered'].includes(solver.forceMode)))
    throw Error('분포 표현 또는 하중 방식 오류');
  if(extended)keys.push('population','forceMode');
  if(format==='4.0'&&lattice==='d2q9'){
    keys.push('originShift','intersectionRule','outletRule');
    if(![0,.25,.5].includes(solver.originShift??0)||!['analytic','stable'].includes(solver.intersectionRule??'analytic')||
       !['legacy','face'].includes(solver.outletRule??'legacy'))throw Error('원통 교점 또는 원점 조건 오류');
  }
  if(Object.keys(solver).some(k=>!keys.includes(k))||solver.rates!==undefined&&
    (collision!=='mrt'||!solver.rates||typeof solver.rates!=='object'||Array.isArray(solver.rates)||
      Object.keys(solver.rates).some(k=>!['bulk','third','fourth'].includes(k))))throw Error('지원하지 않는 해석 조건');
  if(!Object.hasOwn(limits,profile)||!Array.isArray(gridList)||!gridList.length||
    gridList.some((d,i)=>![10,20,40,80,160].includes(d)||d<=gridList[i-1]||profile==='target'&&d<40))
    throw Error('검증 등급과 격자 목록을 확인하세요.');
  if(!['d3q19','d2q9'].includes(lattice)||!['bgk','trt','mrt'].includes(collision)||
     (lattice==='d2q9'&&collision==='mrt')||!Number.isFinite(lambda)||lambda<=0||
     !['mixed','f64','f64q32'].includes(storage)||!['plain','kahan'].includes(accumulation)||
     (backend==='cpu'?accumulation!=='plain':storage!=='mixed')||
     (!['bfl','half','quadratic'].includes(wallRule)&&!(extended&&wallRule==='conservative')&&
       !(format==='4.0'&&lattice==='d2q9'&&wallRule==='bfl2'))||!['legacy','face'].includes(inletRule)||
     !['linear','transverse','quadratic','both'].includes(probeRule)||!validSpeed(uLat,format,profile))
    throw Error('해석기와 장치 조건 불일치');
  if(stopT!==undefined&&!validTime(stopT)) throw Error('공통 시각은 47.2~223.2의 0.16 배수여야 합니다.');
  for(const d of gridList)collisionRates(solver,.5+3*uLat*d/20);
  return {schemaVersion:format,profile,repeats,gridList:[...gridList],solver,criteriaVersion,stopT:stopT??(profile==='legacy'?undefined:160)};
}

export function gradeDfg(row,reference,profile) {
  const metricsFor=([drag,lift,dp,flux],sample)=>[
    compareMetric(sample.loads?.coefficients?.Cd,{...reference.Cd,tolerance:drag}),
    compareMetric(sample.loads?.coefficients?.Cl,{...reference.Cl,tolerance:lift}),
    compareMetric(sample.pressure,{...reference.pressure,tolerance:dp}),
    compareMetric(Number.isFinite(sample.fluxImbalance)?100*sample.fluxImbalance:null,{...reference.flux,unit:'%p',tolerance:flux}),
    compareMetric(sample.outletResidual,{id:'출구 잔차',unit:'1',reference:0,tolerance:1e-6}),
  ];
  const metrics=metricsFor(limits[profile],row);
  const legacy=row.legacy??row,legacyMetrics=metricsFor(limits.legacy,legacy);
  const matched={converged:row.converged===true};
  const reasons=[...new Set([...(row.window?.reasons??[]),row.reason,
    !matched.converged&&!row.reason?'유동 또는 하중 미수렴':null,
    ...metrics.filter(m=>m.reason).map(m=>m.id+' '+m.reason)].filter(Boolean))];
  return {...row,metrics,reasons,status:verdict(metrics,matched),legacyMetrics,legacyStatus:verdict(legacyMetrics,{converged:legacy.converged===true}),
    reason:row.reason??reasons[0]};
}

// 이전 판정이나 반올림된 평균값을 사용하지 않고 저장한 창에서 다시 시작한다.
export function regradeDfg(row,reference,profile){
  const {d,applied,steps,timeD,window,sampling}=row;
  const skip=reason=>({status:'incomparable',reason,reasons:[reason],metrics:[]});
  if(![10,20,40,80,160].includes(d)||!['target','precision'].includes(profile)||profile==='target'&&d<40||
     !validTime(applied?.stopT)||!validSpeed(applied.uLat,applied.schemaVersion,profile)||!Number.isFinite(row.outletResidual))
    return skip('등급 또는 고정 시각 자료 부족');
  const {period,maxSteps,minSteps}=schedule(d,applied.uLat,applied.stopT);
  if(maxSteps!==steps||steps<minSteps||Math.abs(timeD-applied.stopT)>1e-9||!Number.isFinite(timeD)||
    sampling?.period!==period||!Array.isArray(window?.samples)||window.samples.length!==10)return skip('측정 시각 또는 구간 수 불일치');
  const monitor=windowMonitor(period,profile);
  let w;
  for(const [i,s] of window.samples.entries()){
    if(s?.end!==steps-(9-i)*period)return skip('측정 구간 불연속');
    w=monitor(s.end,s);
  }
  if(w.count!==10)return skip('구간 표본 결측');
  const coefficients=Object.fromEntries(['Cd','Cl','Cs','Cm'].map(k=>[k,w.stats[k].mean]));
  return gradeDfg({...row,applied:{...applied,profile},loads:{...row.loads,coefficients},window:w,
    pressure:w.stats.pressure.mean,fluxImbalance:w.maxFlux,converged:w.stable,reason:w.reason},reference,profile);
}

export function aggregate(rows,gridList,cancelled=false) {
  const states=gridList.map(d=>rows.find(r=>r.d===d)?.status??'incomparable');
  return {finestStatus:states.at(-1)??'incomparable',
    suiteStatus:cancelled?'cancelled':states.includes('fail')?'fail':
      states.length&&states.every(s=>s==='pass')?'pass':'incomparable'};
}

const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
function keyFor(r){
  const {levels,reference,...physical}=r.conditions??{};
  const {areaOverD2,...basis}=reference??{};
  return canonical([r.applied,physical,basis,areaOverD2===undefined?null:areaOverD2*r.d,r.sampling?.windows,r.angle,r.deviceId,r.codeVersion,r.geometryVersion]);
}
function consistent(r){
  const {d,steps,timeD,applied:a,conditions:c,sampling}=r;
  if(!a||!validSpeed(a.uLat,a.schemaVersion,a.profile)||!r.converged||!Number.isFinite(timeD)||a.local||a.blockMode==='tiles')return false;
  if(a.stopT!=null&&Math.abs(timeD-a.stopT)>1e-9||steps!=null&&Math.abs(steps*a.uLat/d-timeD)>1e-9)return false;
  if(sampling){
    const expected=schedule(d,a.uLat,a.stopT);
    if(Object.keys(expected).some(k=>sampling[k]!==expected[k]))return false;
  }
  if(!c)return true;
  const t=.5+3*a.uLat*d/c.reD,l=c.levels?.[0];
  if(!Number.isFinite(t)||c.levels?.length!==1||l.d!==d||!(Math.abs(l.tau-t)<1e-10))return false;
  const rates=collisionRates(a,t);
  return Object.keys(rates).every(k=>l[k]===undefined||l[k]===rates[k]);
}
function representative(r,id){
  const runs=r.trials??[r],key=id==='Δp'?'pressure':id;
  const raw=runs.map(t=>t.metrics?.find(m=>m.id===id)?.value);
  const unique=!r.trials||runs.every(t=>t.trial==null)||[1,2,3].every(i=>runs.some(t=>t.trial===i));
  const valid=unique&&(!r.trials||runs.length===3)&&runs.every(t=>t.d===r.d&&t.timeD===r.timeD&&consistent(t)&&keyFor(t)===keyFor(r));
  const mean=valid&&raw.every(Number.isFinite)?raw.reduce((a,b)=>a+b,0)/raw.length:null;
  const half=r.trials?(Math.max(...raw)-Math.min(...raw))/2:r.repeatSpread?.[id];
  const spread=Math.max(half??0,...runs.map(t=>t.window?.stats?.[key]?.drift??0));
  return {raw,mean,half,spread};
}

// 동일한 시간과 조건의 연속 세 격자만 사용하고 실패한 묶음도 보존한다.
export function series(rows) {
  const result={Cd:[],Cl:[],'Δp':[]};
  for(const [id,groups] of Object.entries(result)) {
    for(let i=2;i<rows.length;i++) {
      const triple=rows.slice(i-2,i+1).reverse();
      const [fine,middle,coarse]=triple;
      const samples=triple.map(r=>representative(r,id));
      const values=samples.map(s=>s.mean);
      const matched=fine.d===middle.d*2&&middle.d===coarse.d*2&&values.every(Number.isFinite)&&
        triple.every(r=>consistent(r)&&r.timeD===fine.timeD&&keyFor(r)===keyFor(fine));
      const spread=samples.map(s=>s.spread);
      const repeats=samples.every(s=>Number.isFinite(s.half));
      const noisy=values.some((x,j)=>j>0&&Math.abs(x-values[j-1])<=spread[j]+spread[j-1]);
      const g=gridConvergence(...values,2,{matched,spread:noisy?Infinity:0});
      g.grids=triple.map(r=>r.d).reverse();
      g.repeats=repeats;
      g.samples=samples;
      g.unit=id==='Δp'?'Pa':'1';
      g.consistency='incomparable';
      if(!matched)g.reason='격자·해석 조건·물리 시각 불일치 또는 미수렴';
      else if(noisy)g.reason='격자 차이가 반복 편차 또는 시간 변동 이내';
      if(g.fine!==null){
        g.absolute=g.fine*Math.abs(values[0]);
        const prev=groups.at(-1);
        if(prev?.p>0 && prev.repeats && repeats && Number.isFinite(fine.applied.stopT)){
          const ok=Math.sign(prev.values[1]-prev.values[0])===Math.sign(values[1]-values[0])&&
            Math.abs(prev.p-g.p)<=.5 && g.absolute<prev.absolute &&
            Math.abs(prev.extrapolated-values[0])<=g.absolute;
          g.consistency=ok?'pass':'fail';
        }else g.detail='공통 종료 시각, 반복 편차와 연속 두 묶음 필요';
      }
      groups.push(g);
    }
  }
  return result;
}


// 한 변수씩 교체해 기존 격자·시각과 관측 조건을 고정한다.
export function dfgExperiments({extended=false}={}){
  const fixed={lattice:'d2q9',collision:'trt',lambda:3/16,storage:'mixed',accumulation:'kahan',
    wallRule:'bfl',inletRule:'legacy',probeRule:'linear',uLat:.02,population:'shifted',forceMode:'centered'};
  const changes=Object.entries({wallRule:'quadratic',probeRule:'both',inletRule:'face',accumulation:'plain',uLat:.01});
  if(extended)changes.push(['intersectionRule','stable'],['outletRule','face'],['originShift',.25],['originShift',.5]);
  const combined=extended?[0,.25,.5].map(originShift=>({axis:'probeShift',solver:{...fixed,probeRule:'both',originShift}})):[];
  if(extended)combined.push({axis:'bfl2',solver:{...fixed,wallRule:'bfl2',probeRule:'both'}});
  return [{axis:null,solver:fixed},...changes.map(([axis,value])=>({axis,solver:{...fixed,[axis]:value}})),...combined];
}

export function dfgGrades(selection='precision',depth){
  if(!['precision','target','both'].includes(selection))throw Error('원통 등급은 precision, target, both 중 하나입니다.');
  return (selection==='both'?['precision','target']:[selection]).map(profile=>{
    const levels=profile==='precision'?[20,40,80,160]:[40,80,160];
    if(depth!==undefined&&!levels.includes(depth))throw Error('등급과 원통 격자 불일치');
    return {profile,gridList:depth===undefined?levels:[depth]};
  });
}

// 부분 시험은 개별 수치만 남기며 완전한 격자·반복·관측창이 있어야 승격한다.
export function auditDfgGrade(rows,profile,solver,reference){
  const levels=dfgGrades(profile)[0].gridList;
  const fullGrade=levels.length===rows.length&&levels.every((d,i)=>rows[i].d===d);
  const meta={profile,probeRule:solver.probeRule,originShift:solver.originShift??0,fullGrade};
  const skip=reason=>({...meta,status:'incomparable',reason});
  if(!fullGrade)return skip('전체 격자 필요');
  const checked=[];
  for(const {trials} of rows){
    const d=levels[checked.length];
    if(trials?.length!==3||!trials.every((t,i)=>t.trial===i+1&&t.d===d&&t.applied?.backend==='webgpu'&&
       t.applied.profile===profile&&t.applied.stopT===160&&t.sampling?.windows===10&&
       Object.entries(solver).every(([k,v])=>t.applied[k]===v)&&
       (t.applied.originShift??0)===meta.originShift))return skip('반복 또는 적용 조건 불일치');
    const samples=trials.map(t=>regradeDfg(t,reference,profile));
    if(samples.some(t=>t.status==='incomparable'))return skip('구간 불일치');
    checked.push({...samples[0],trials:samples});
  }
  const gridSeries=series(checked);
  const numerical=checked.every(r=>r.trials.every(t=>t.status==='pass'));
  const estimated=Object.values(gridSeries).every(groups=>groups.every(g=>g.fine!==null&&g.repeats));
  const consistent=estimated&&Object.values(gridSeries).every(groups=>
    groups.every(g=>g.asymptotic)&&(profile==='target'||groups[1].consistency==='pass'));
  return {...meta,gridSeries,numerical,estimated,consistent,
    status:!numerical?'fail':!estimated?'incomparable':consistent?'pass':'fail'};
}

// 36~55단계의 시간창은 고정된 Re 20 원통 사례다. 기록된 평균과 통과 표시는 사용하지 않는다.
export function replayDfg(raw,reference){
  const base=dfgExperiments()[0].solver;
  function group(profile,uLat,gridList){
    const expected={...base,uLat,profile,backend:'webgpu',schemaVersion:'4.0',stopT:160};
    const rows=gridList.map(d=>{
      const samples=raw.filter(r=>r.d===d&&r.applied?.profile===profile&&r.applied.uLat===uLat);
      const reject=reason=>({d,applied:expected,status:'incomparable',reason});
      if(samples.length!==3||![1,2,3].every(n=>samples.some(r=>r.trial===n))||
          samples.some(r=>canonical(r.applied)!==canonical(expected)||r.sampling?.windows!==10))
        return reject('반복 번호 또는 관측 조건 불일치');
      const trials=samples.map(r=>regradeDfg(r,reference,profile));
      if(trials.some(t=>t.status==='incomparable'))return reject('측정 시각 또는 관측창 불일치');
      return {...trials[0],trials,status:trials.every(t=>t.status==='pass')?'pass':'fail',
        reasons:[...new Set(trials.flatMap(t=>t.reasons))]};
    });
    return {profile,uLat,rows,gridSeries:series(rows),...aggregate(rows,gridList)};
  }
  return {precision:group('precision',.02,[20,40,80,160]),target:group('target',.02,[40,80,160]),
    slow:group('target',.01,[40])};
}
