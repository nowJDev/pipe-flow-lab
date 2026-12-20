// 일반 모델과 독립적인 검증 조건, 진행률, 오차와 관측 결과를 표시한다.
import {evidenceRecord} from './guide/record.js';
import { gradeLabel } from './guide/evidence.js';
import { dfgOptions, setDfgControls } from './dfg-controls.js';
import { fmt } from './engineering.js';

const $=id=>document.getElementById(id);
const value=x=>Number.isFinite(x)?fmt(x):'—';
const labels={pass:'통과',fail:'실패',incomparable:'비교 불가',cancelled:'중단'};
const descriptions={
  ahmed25:'25° 경사 차체 · 형상 및 탐침 검사 · 실험 조건은 별도 검증합니다.',
  naca0012:'대칭 익형 단면 · 두께와 좌표 검사 · 실제 양력은 별도 검증합니다.',
  fields:'8셀 · 100회 · 밀도와 유속 보존, 정지 벽 합력',
  plates:'12행 · 벽 위치 0.25 / 0.5 / 0.75셀 · CPU 단면 시험',
  agreement:'구체·자동차·비행기 · 기존 외피 8셀 · 1,600회 · 기준 CPU, 실측 WebGPU',
  sphere:'Re 30 · 기존 외피 · 8 / 12셀 · 270°와 90°',
  dfg:'원통 채널 · Re 20 · 0.2 m/s · 기존 기록을 재현하려면 BGK와 기존 합산을 선택하세요.',
  car:'미러 유무',plane:'지지대 유무',
};

export function describeStudy(g){
  return g.reason??[labels[g.consistency],g.detail].filter(Boolean).join(' · ');
}

export function validationPanel(run,stop,observe) {
  const cases=$('case-id'), engine=$('case-backend'), state=$('validation-state'), out=$('validation-results');
  let running=false, jobId=0, completed=[], partial;
  const controls=$('dfg-options');
  function notify(kind,r={}) {
    if(kind==='validate' || kind==='reset') jobId++;
    observe({kind,jobId,caseId:cases.value,label:cases.selectedOptions[0].textContent,
      backend:r.applied?.backend ?? engine.value,caseVersion:r.caseVersion,
      steps:r.steps,status:r.status,metrics:r.metrics,rows:r.rows,suiteStatus:r.suiteStatus,finestStatus:r.finestStatus,gridSeries:r.gridSeries,reason:r.reason,message:state.textContent});
  }
  function busy(active) {
    running=active;
    controls.disabled=active;
    $('validate').hidden=active;
    $('stop-validation').hidden=!active;
  }
  function change() {
    if(running) stop();
    const id=cases.value,parts=['car','plane'].includes(id);
    const reference=['ahmed25','naca0012'].includes(id);
    engine.disabled=reference||parts||id==='plates'||id==='agreement';
    if(engine.disabled) engine.value=reference||id==='plates'?'cpu':'webgpu';
    setDfgControls(id==='dfg',engine.value==='webgpu');
    $('case-note').textContent=descriptions[id]+(parts?' · Re 30 · 270°와 45° · 16~128셀 · 수 분 소요':'');
    state.textContent='';
    notify('reset');
    out.replaceChildren();
  }
  controls.onchange=cases.onchange=engine.onchange=change;
  change();
  $('validate').onclick=()=>{
    completed=[];
    partial=undefined;
    busy(true);
    state.dataset.error='false';
    state.textContent='검증 준비 중 · 일반 해석은 검증 종료 후 재개합니다.';
    out.replaceChildren();
    notify('validate');
    run(cases.value,engine.value,cases.value==='dfg'?dfgOptions(engine.value==='webgpu'):undefined);
  };
  $('stop-validation').onclick=stop;

  function table(headers,rows) {
    const table=document.createElement('table');
    const header=table.createTHead().insertRow();
    for(const name of headers) {
      const th=document.createElement('th');
      th.textContent=name;
      header.append(th);
    }
    const body=table.createTBody();
    for(const row of rows) {
      const tr=body.insertRow();
      for(const v of row) {
        const td=tr.insertCell();
        td.textContent=v;
        if(/^(실패|비교 불가)/.test(v)) td.dataset.error='true';
      }
    }
    const wrap=document.createElement('div');
    wrap.className='metrics-wrap';
    wrap.setAttribute('role','region');
    wrap.setAttribute('aria-label',headers.slice(0,3).join(' · '));
    wrap.tabIndex=0;
    wrap.append(table);
    out.append(wrap);
    return body;
  }
  function note(text) {
    const p=document.createElement('p');
    p.textContent=text;
    p.style.overflowWrap='anywhere';
    out.append(p);
  }
  function display(r) {
    busy(false);
    if(r.status==='cancelled'&&completed.length)r={...partial,...r,rows:completed,suiteStatus:'cancelled',metrics:[]};
    const record=evidenceRecord({channel:'validation',jobId,caseId:r.caseId??cases.value,
      geometryKey:r.caseVersion,requested:r.requested??{backend:engine.value},applied:r.applied,
      conditions:r.applied,policy:r.applied?.solver,rawSource:'#rows'},r.metrics??[]);
    r={...r,record};
    state.dataset.error=String((r.suiteStatus??r.status)!=='pass');
    state.textContent=[r.observation?'표본 검사':'검증',gradeLabel(r),r.reason,r.interrupted?'일시정지 포함 · 시간 비교 제외':'',
      r.applied?.backend,r.caseVersion?'v'+r.caseVersion:'',r.timing?fmt(r.timing.totalMs/1000)+' s':''].filter(Boolean).join(' · ');
    note(['현재 실행',record.testId,record.codeVersion??'버전 미확인',record.appliedDevice,'실행 ID '+record.runId].filter(Boolean).join(' · '));
    notify(r.status==='cancelled'?'cancel':'validationResult',r);
    if(r.suiteStatus&&r.rows?.length)return showDfg(r);
    if(r.geometryStatus) {
      note('형상 '+labels[r.geometryStatus]+' · 물리 판정 '+labels[r.physicalStatus]+' · '+(r.reason??''));
      note('수치 검증 '+labels[r.numericalStatus??'incomparable']+
        ' · 실험 대조 '+labels[r.physicalStatus]+' · 현재 적용 범위는 기준 형상과 탐침 좌표입니다.');
      note('일반 모델의 압력·하중을 이 실험의 성능값으로 사용할 수 없습니다.');
      if(r.source)note('기준 자료 '+(r.source.url??r.source));
    }
    if(!r.metrics?.length) return;
    table(['항목','단위','기준','실측','오차','허용','판정'],r.metrics.map(m=>{
      const error=x=>m.errorKind==='relative'&&Number.isFinite(x)?fmt(x*100)+'%':value(x);
      return [m.id,m.unit,value(m.reference),value(m.value),error(m.error),(m.strict?'< ':'≤ ')+error(m.tolerance),[labels[m.status],m.reason].filter(Boolean).join(' · ')];
    }));
    if(r.observation) {
      note('부품을 켠 값에서 끈 값을 뺀 차이입니다. A/D² = L/D = 1이며 반복·격자 편차 검토 전에는 효과를 확정하지 않습니다.');
      table(['풍향','셀/D','ΔCd','ΔCl','ΔCm','공통 ΔCp 평균','후류 Δu/U 평균 (좌·우 각 0.1D, 0.25D)'],
        r.rows.map(a=>a.reason?[a.angle+'°',a.depth,'—','—','—','—',a.reason]:[a.angle+'°',a.depth,value(a.delta.Cd),value(a.delta.Cl),value(a.delta.Cm),
          value(a.pressure.mean),a.wake.map(w=>value(w.mean)).join(' / ')]));
    } else if(r.rows?.[0]?.loads) {
      table(['셀/D','유입','최초 수렴','종료','하중','Cd','Cl','Δp (Pa)','유량 차이','판정'],
        r.rows.map(a=>[a.d,a.angle+'°',a.first??'—',a.steps,a.converged?'안정':'미확정',value(a.loads.coefficients?.Cd),
          value(a.loads.coefficients?.Cl),value(a.pressure),value(a.fluxImbalance*100)+'%',labels[a.status]??'—']));
    }
  }

  function showDfg(r){
    const opts=r.applied;
    const solver=opts?.solver;
    if(solver)note([solver.lattice.toUpperCase(),solver.collision.toUpperCase(),
      solver.population==='shifted'?'이동 분포':'기본 분포',solver.forceMode==='centered'?'정지항 분리':'기존 하중',
      solver.collision==='trt'?'Λ '+solver.lambda:null,solver.wallRule,solver.inletRule,solver.probeRule,
      'U '+solver.uLat,opts.backend==='cpu'?solver.storage:solver.accumulation,opts.repeats+'회',
      '판정 '+opts.profile+' v'+opts.criteriaVersion].filter(Boolean).join(' · '));
    const button=document.createElement('button');
    button.className='jump';
    button.textContent='첫 실패 항목으로 이동';
    button.hidden=true;
    out.append(button);
    if(solver){
      const save=document.createElement('button');
      save.textContent='측정값 저장 (JSON)';
      save.className='jump';
      save.onclick=()=>{
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob([JSON.stringify(r,null,2)],{type:'application/json'}));
        link.download='dfg-'+solver.lattice+'-'+solver.collision+'.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      };
      out.append(save);
    }
    const overview=table(['셀/D','최초 수렴','종료','T*','하중','Cd','Cl','Δp (Pa)','유량 차이','기존 기준','판정','사유'],
      r.rows.map(a=>[a.d,a.first??'—',a.steps??'—',value(a.timeD),a.converged?'안정':'미확정',
        value(a.loads?.coefficients?.Cd),value(a.loads?.coefficients?.Cl),value(a.pressure),
        Number.isFinite(a.fluxImbalance)?value(a.fluxImbalance*100)+'%p':'—',labels[a.legacyStatus]??'—',labels[a.status],a.reasons?.join(' · ')||a.reason||'']));
    const other=r.rows.filter(a=>a.alternative);
    if(other.length)note('같은 10구간 재판정 · '+other.map(a=>a.d+'셀 '+(a.alternative.profile==='target'?'최종':'정밀')+
      ' '+labels[a.alternative.status]+' '+a.alternative.reasons.join(' · ')).join(' / '));
    if(['3.0','4.0'].includes(opts?.schemaVersion))table(['셀/D','τ','짝 이완율','홀 이완율','GPU 버퍼 (MiB)','실행 (s)'],
      r.rows.map(a=>[a.d,value(a.relaxation?.tau),value(a.relaxation?.shear),value(a.relaxation?.odd),
        value(a.allocatedBytes/2**20),value(a.ms/1000)]));
    const stress=r.rows.filter(a=>a.stress);
    if(stress.length){
      note('독립 원호 적분은 종료 시각의 단일 장에서 계산합니다. 판정에는 시간창의 운동량 교환법을 유지합니다.');
      table(['셀/D','원점 이동 (셀)','원호 수','응력 Cd','응력 Cl','벽 링크','대체 교점'],
        stress.map(a=>[a.d,a.originShift,a.stress.count,value(a.stress.Cd),value(a.stress.Cl),a.geometry.links,a.geometry.fallback]));
    }
    const balances=r.rows.filter(a=>a.massBalance);
    if(balances.length)table(['셀/D','영역 변화','외부 순유입','벽 순유입','질량원','수지 잔차','보정 이전 벽','보정량'],
      balances.map(a=>[a.d,...['deltaMass','boundary','wall','source','residual','wallRaw','correction'].map(k=>value(a.massBalance[k]))]));
    if(opts?.stopT)note('기존 기준은 같은 종료 시각의 마지막 3구간 하중과 마지막 압력·유량으로 판정합니다. 선택한 판정은 10구간을 검사합니다.');
    const metrics=r.rows.flatMap(a=>a.metrics.map(m=>({...m,id:a.d+'셀 '+m.id})));
    let body;
    if(metrics.length){
      body=table(['항목','단위','기준','실측','오차','허용','남은 허용폭','판정'],metrics.map(m=>{
        const error=x=>m.errorKind==='relative'&&Number.isFinite(x)?fmt(x*100)+'%':value(x);
        return [m.id,m.unit,value(m.reference),value(m.value),error(m.error),error(m.tolerance),error(m.margin),
          [labels[m.status],m.reason].filter(Boolean).join(' · ')];
      }));
    }
    const target=(body?.querySelector('[data-error=true]')??overview.querySelector('[data-error=true]'))?.parentElement;
    if(target){
      button.hidden=false;
      target.tabIndex=-1;
      button.onclick=()=>{target.focus();target.scrollIntoView({block:'center'});};
    }
    const windows=r.rows.filter(a=>a.window?.stats);
    if(windows.length){
      note('마지막 10구간의 시간 안정성입니다. 압력은 각 구간 끝에서 읽습니다.');
      table(['셀/D','구간','최대 잔차','Cl 표준편차','Cl 범위 / 한계','Cl 전후반 차이 / 한계','Δp 범위','압력 마지막 값','독립 출구 잔차'],
        windows.map(a=>[a.d,a.window.startStep+'~'+a.window.endStep,value(a.window.maxResidual),value(a.window.stats.Cl.sd),
          value(a.window.stats.Cl.span)+' / '+value(a.window.stats.Cl.tolerance),value(a.window.stats.Cl.drift)+' / '+value(a.window.stats.Cl.tolerance/2),value(a.window.stats.pressure.span),value(a.pressures?.[a.applied?.probeRule]),value(a.faceResidual)]));
    }
    const groups=Object.entries(r.gridSeries??{}).flatMap(([k,items])=>items.map(g=>[k+' ('+g.unit+')',g.grids.join(' → '),
      value(g.p),value(g.extrapolated),g.fine===null?'—':value(100*g.fine)+'%',value(g.absolute),describeStudy(g)]));
    if(groups.length){
      note('공간 수렴은 기준해와 따로 판정합니다. 공통 시각에서 4개 이상 연속 격자를 3회 반복해야 연속 판정이 가능합니다.');
      table(['항목','격자','관측 차수','외삽값','세밀 GCI','절대 추정폭','연속 판정'],groups);
    }
    if(r.gridStudy?.Cd&&opts?.stopT===undefined){
      note('기존 종료 시각별 Cd GCI '+(r.gridStudy.Cd.reason??(value(r.gridStudy.Cd.fine*100)+'%'))+' · 진단 전용');
    }
  }
  function progress(r) {
    if(r.completed){
      completed.push(r.completed);
      partial={caseId:r.caseId,caseVersion:r.applied.caseVersion,schemaVersion:r.applied.schemaVersion,
        requested:r.applied,applied:r.applied,gridSeries:r.gridSeries};
    }
    state.textContent=['검증 중',r.run&&r.run+'회차',r.label,r.angle!=null?r.angle+'°':'',r.d||r.depth?(r.d||r.depth)+'셀':'',
      r.maxSteps?r.steps+' / '+r.maxSteps:''].filter(Boolean).join(' · ');
    notify('validationProgress',r);
  }
  return {get running(){return running;},display,progress};
}
