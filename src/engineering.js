// 입력 초안과 실제 적용한 조건을 분리하고 유효한 구간의 하중만 표시한다.
import { resolveConditions, toMs } from './simulation/flow/conditions.js';

const $=id=>document.getElementById(id);
export const fmt=v=>Number(v.toPrecision(6)).toString();
const vector=(v,axis=false)=>'('+v.map(x=>axis&&Math.abs(x)<1e-12?'0':fmt(x)).join(', ')+')';
const properties=c=>c?.nu?'Re '+fmt(c.reD)+' · Ma '+fmt(c.mach)+' · ν '+fmt(c.nu)+' m²/s · 동압 '+fmt(c.dynamicPressurePa)+' Pa':'';

export function engineering(apply,observe=()=>{}) {
  let input={},active,dirty=false;
  function draft() {
    const mode=$('mode').value,physical=mode==='physical',requestLoads=physical||$('load-request').checked;
    $('physical').hidden=!physical;
    $('load-choice').hidden=physical;
    $('ratios').hidden=physical||!requestLoads;
    $('origin').hidden=!requestLoads;
    const data={mode,requestLoads,originD:['x','y','z'].map(i=>$('origin-'+i).value),
      speedMs:toMs($('wind-speed').value,$('speed-unit').value)};
    for(const key of ['lengthM','areaM2','temperatureC','densityKgM3','momentLengthM','areaOverD2','momentLengthOverD'])
      data[key]=$(key).value;
    const preview=$('condition-preview');
    try {
      const c=resolveConditions(data);
      observe({kind:dirty?'edit':'apply',dirty,conditions:c});
      preview.dataset.error='false';
      preview.textContent=[dirty?'적용 전':'',properties(c)].filter(Boolean).join(' · ');
      $('apply-conditions').disabled=false;
      return data;
    } catch(error) {
      observe({kind:'edit',dirty,partial:error.partial,error:error.message});
      preview.dataset.error='true';
      preview.textContent=[properties(error.partial),error.message].filter(Boolean).join(' · ');
      $('apply-conditions').disabled=true;
    }
  }
  function clear() {
    active=null;
    $('load-result').hidden=true;
    for(const id of ['load-values','load-state','load-reference']) $(id).textContent='';
  }
  let autoArea,autoLength;
  $('conditions').oninput=({target})=>{
    if(target.id==='areaM2') autoArea=false;
    if(target.id==='momentLengthM') autoLength=false;
    if(target.id==='lengthM') {
      if(autoArea) $('areaM2').value=target.value?Math.PI*Number(target.value)**2/4:'';
      if(autoLength) $('momentLengthM').value=target.value;
    }
    dirty=true;
    clear();
    draft();
  };
  $('apply-conditions').onclick=()=>{
    const data=draft();
    if(!data) return;
    input=data;
    dirty=false;
    draft();
    apply();
  };
  function reset(id) {
    input={};dirty=false;
    $('mode').value='demo';
    $('load-request').checked=false;
    const sphere=id==='sphere';
    autoArea=autoLength=sphere;
    $('areaOverD2').value=sphere?Math.PI/4:'';
    $('momentLengthOverD').value=sphere?1:'';
    $('areaM2').value=sphere?Math.PI*Number($('lengthM').value)**2/4:'';
    $('momentLengthM').value=sphere?$('lengthM').value:'';
    for(const i of ['x','y','z']) $('origin-'+i).value=0;
    $('reference-help').textContent=({sphere:'구체 · 지름 D, A = πD²/4',car:'자동차 · 전장 D, 정면 면적 A',plane:'비행기 · 동체 길이 D, 주익 면적 A, 기준 시위 L'})[id]
      ?? '기준 면적 A와 길이 L을 확인하세요.';
    draft();
  }
  function selected(c) {
    if(dirty||!c.requestLoads) return;
    active=c;
    const r=c.reference;
    $('load-reference').textContent=['A/D² '+fmt(r.areaOverD2),'L/D '+fmt(r.momentLengthOverD),
      'O/D '+vector(r.originD),'항력축 '+vector(r.eD,true),'양력축 +y','옆축 '+vector(r.eS,true),
      c.reL?'Re_L '+fmt(c.reL):'',...c.levels.map(l=>l.d+'셀 τ '+fmt(l.tau))].filter(Boolean).join(' · ');
    render({steps:0});
  }
  function render({loads,steps,firstConvergence}) {
    if(!active||dirty) return;
    $('load-result').hidden=false;
    const {state='collecting',reason,coefficients:v,dimensional:w}=loads??{};
    const label={collecting:'구간 수집 중',unavailable:'하중 산출 불가',preview:'미확정',stable:'안정'}[state];
    const dt=active.levels[0].dtS;
    $('load-state').textContent=[label,reason,dt?'물리 시간 '+fmt(dt*steps)+' s':'',
      firstConvergence?'유동 최초 수렴 '+firstConvergence+'회':'',v?loads.startStep+'–'+loads.endStep+'회 평균':''].filter(Boolean).join(' · ');
    $('load-values').textContent=v?Object.entries(v).map(([k,n])=>k+' '+fmt(n)).join('   ')+
      (w?'\n항력 '+fmt(w.dragN)+' N · 양력 '+fmt(w.liftN)+' N · 횡력 '+fmt(w.sideN)+' N\n모멘트 xyz '+vector(w.momentNm)+' N·m · CdA '+fmt(w.CdA)+' m² · 항력 동력 '+fmt(w.dragPowerW)+' W':''):'';
  }
  return {reset,clear,selected,render,get input(){return input;}};
}
