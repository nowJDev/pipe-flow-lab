// 일반 모델과 독립적인 검증 조건, 진행률, 오차와 관측 결과를 표시한다.
import { fmt } from './engineering.js';

const $=id=>document.getElementById(id);
const value=x=>Number.isFinite(x)?fmt(x):'—';
const labels={pass:'통과',fail:'실패',incomparable:'비교 불가',cancelled:'중단'};
const descriptions={
  fields:'8셀 · 100회 · 밀도와 유속 보존, 정지 벽 합력',
  plates:'12행 · 벽 위치 0.25 / 0.5 / 0.75셀 · CPU 단면 시험',
  agreement:'구체·자동차·비행기 · 기존 외피 8셀 · 1,600회 · 기준 CPU, 실측 WebGPU',
  sphere:'Re 30 · 기존 외피 · 8 / 12셀 · 270°와 90°',
  dfg:'Re 20 · 10 / 20 / 40셀 · 0.2 m/s · 40셀 격자 판정 · CPU는 수십 분 걸릴 수 있습니다.',
  car:'미러 유무',plane:'지지대 유무',
};

export function validationPanel(run,stop,observe) {
  const cases=$('case-id'), engine=$('case-backend'), state=$('validation-state'), out=$('validation-results');
  let running=false, jobId=0;
  function notify(kind,r={}) {
    if(kind==='validate' || kind==='reset') jobId++;
    observe({kind,jobId,caseId:cases.value,label:cases.selectedOptions[0].textContent,
      backend:r.applied?.backend ?? engine.value,caseVersion:r.caseVersion,
      steps:r.steps,status:r.status,metrics:r.metrics,reason:r.reason,message:state.textContent});
  }
  function busy(active) {
    running=active;
    $('validate').hidden=active;
    $('stop-validation').hidden=!active;
  }
  function change() {
    if(running) stop();
    const id=cases.value,parts=['car','plane'].includes(id);
    engine.disabled=parts||id==='plates'||id==='agreement';
    if(engine.disabled) engine.value=id==='plates'?'cpu':'webgpu';
    $('case-note').textContent=descriptions[id]+(parts?' · Re 30 · 270°와 45° · 16~128셀 · 수 분 소요':'');
    state.textContent='';
    notify('reset');
    out.replaceChildren();
  }
  cases.onchange=engine.onchange=change;
  change();
  $('validate').onclick=()=>{
    busy(true);
    state.dataset.error='false';
    state.textContent='검증 준비 중 · 일반 해석은 검증 종료 후 재개합니다.';
    out.replaceChildren();
    notify('validate');
    run(cases.value,engine.value);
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
    out.append(table);
  }
  function note(text) {
    const p=document.createElement('p');
    p.textContent=text;
    out.append(p);
  }
  function display(r) {
    busy(false);
    state.dataset.error=String(r.status!=='pass');
    state.textContent=[r.observation?'표본 검사':'검증',labels[r.status],r.reason,
      r.applied?.backend,r.caseVersion?'v'+r.caseVersion:'',r.timing?fmt(r.timing.totalMs/1000)+' s':''].filter(Boolean).join(' · ');
    notify(r.status==='cancelled'?'cancel':'validationResult',r);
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
    if(r.gridStudy) {
      note('FEATFLOW DFG 2D-1 · 기준해 오차와 공간 수렴은 별도 판정입니다. Cd의 세밀 격자 GCI 목표는 3% 이하입니다.');
      table(['항목','관측 차수','외삽값','세밀 GCI','점근비','공간 수렴'],Object.entries(r.gridStudy).map(([k,g])=>
        [k,value(g.p),value(g.extrapolated),g.fine===null?'—':value(g.fine*100)+'%',value(g.ratio),g.reason??labels[g.status]??'관측']));
    }
  }
  function progress(r) {
    state.textContent=['검증 중',r.label,r.angle!=null?r.angle+'°':'',r.d||r.depth?(r.d||r.depth)+'셀':'',
      r.maxSteps?r.steps+' / '+r.maxSteps:''].filter(Boolean).join(' · ');
    notify('validationProgress',r);
  }
  return {get running(){return running;},display,progress};
}
