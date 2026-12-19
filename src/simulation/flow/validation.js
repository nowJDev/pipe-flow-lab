// 기준해 오차와 공간 수렴 지수를 계산하고 조건 불일치와 수치 실패를 구분한다.
import {version as caseVersion} from './benchmarks.js';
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

// 등급별 허용폭의 순서는 항력 상대값, 양력 절대값, 압력차 상대값, 유량 차이(%p)다.
export const criteriaVersion='2.0',schemaVersion='2.0';
const limits={legacy:[.05,.002,.05,.5],precision:[.01,.0005,.01,.1],target:[.005,.0002,.005,.05]};

export function dfgRequest(options={},backend) {
  const {profile='legacy',gridList=[10,20,40],stopT,repeats=1}=options;
  if(options.schemaVersion!==undefined&&options.schemaVersion!==schemaVersion||
     options.caseVersion!==undefined&&options.caseVersion!==caseVersion)throw Error('지원하지 않는 결과 형식 또는 기준 사례 버전');
  if(![1,3].includes(repeats)||options.criteriaVersion!==undefined&&options.criteriaVersion!==criteriaVersion)throw Error('판정 버전 또는 반복 횟수 불일치');
  const solver={lattice:'d3q19',collision:'bgk',lambda:3/16,storage:'mixed',accumulation:'plain',
    wallRule:'bfl',inletRule:'legacy',probeRule:'linear',uLat:.04,...options.solver};
  const {lattice,collision,lambda,storage,accumulation,wallRule,inletRule,probeRule,uLat}=solver;
  const keys=['lattice','collision','lambda','storage','accumulation','wallRule','inletRule','probeRule','uLat','rates'];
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
     !['bfl','half','quadratic'].includes(wallRule)||!['legacy','face'].includes(inletRule)||
     !['linear','transverse','quadratic','both'].includes(probeRule)||![.02,.04].includes(uLat))
    throw Error('해석기와 장치 조건 불일치');
  if(stopT!==undefined && (!Number.isFinite(stopT)||stopT<47.2||stopT>223.2||
      Math.abs(stopT/.16-Math.round(stopT/.16))>1e-8)) throw Error('공통 시각은 47.2~223.2의 0.16 배수여야 합니다.');
  for(const d of gridList)collisionRates(solver,.5+3*uLat*d/20);
  return {schemaVersion,profile,repeats,gridList:[...gridList],solver,criteriaVersion,stopT:stopT??(profile==='legacy'?undefined:160)};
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
  return {...row,metrics,status:verdict(metrics,matched),legacyMetrics,legacyStatus:verdict(legacyMetrics,{converged:legacy.converged===true}),
    reason:row.reason??(matched.converged?undefined:'유동 또는 하중 미수렴')};
}

export function aggregate(rows,gridList,cancelled=false) {
  const states=gridList.map(d=>rows.find(r=>r.d===d)?.status??'incomparable');
  return {finestStatus:states.at(-1)??'incomparable',
    suiteStatus:cancelled?'cancelled':states.includes('fail')?'fail':
      states.length&&states.every(s=>s==='pass')?'pass':'incomparable'};
}

// 동일한 시간과 조건의 연속 세 격자만 사용하고 실패한 묶음도 보존한다.
export function series(rows) {
  const result={Cd:[],Cl:[],'Δp':[]};
  for(const [id,groups] of Object.entries(result)) {
    for(let i=2;i<rows.length;i++) {
      const triple=rows.slice(i-2,i+1).reverse();
      const [fine,middle,coarse]=triple;
      const values=triple.map(r=>r.metrics.find(x=>x.id===id)?.value);
      const matched=fine.d===middle.d*2 && middle.d===coarse.d*2 && Number.isFinite(fine.timeD) &&
        triple.every(r=>r.converged && r.timeD===fine.timeD && r.applied &&
          JSON.stringify(r.applied)===JSON.stringify(fine.applied));
      const key=id==='Δp'?'pressure':id;
      const spread=triple.map(r=>Math.max(r.repeatSpread?.[id]??0,r.window?.stats?.[key]?.drift??0));
      const repeats=triple.every(r=>Number.isFinite(r.repeatSpread?.[id]));
      const noisy=values.some((x,j)=>j>0&&Math.abs(x-values[j-1])<=spread[j]+spread[j-1]);
      const g=gridConvergence(...values,2,{matched,spread:noisy?Infinity:0});
      g.grids=triple.map(r=>r.d).reverse();
      g.repeats=repeats;
      g.consistency='incomparable';
      if(!matched)g.reason='격자·해석 조건·물리 시각 불일치 또는 미수렴';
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
