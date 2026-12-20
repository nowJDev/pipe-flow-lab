// 상세 벽면 연구 조건과 부품별 격자 차이 지도를 관리한다.
import { policyIntersection } from './simulation/flow/wall-series.js';
const $=id=>document.getElementById(id);
export function wallPanel(view,run) {
  const mode=$('wall-map-mode'),part=$('wall-part'),note=$('wall-note');
  const protect=$('wall-protect'),expand=$('wall-expand'),refine=$('wall-refine'),radiusChoice=$('wall-support');
  let config,snapshot,reference;
  function compare(data) {
    const d=data?.diagnostics,s=d?.surfaceStudy,study=d?.applied?.study;
    if(!study||!s?.pairs||data.status!=='converged'||d.maxD!==study.levels.at(-1))return;
    const {refinement,expand,...fixed}=study;
    const key=JSON.stringify([d.geometryKey,d.appliedConditions,d.applied.population,fixed,
      s.fromD,s.toD,s.sampleVersion,s.steps]);
    if(refinement==='geometry'&&!expand){
      reference={key,pairs:s.pairs.map(({id,partId,side,areaD2,deltaCp})=>({id,partId,side,areaD2,deltaCp}))};
      note.textContent='기준 표본 보관 · 동일 조건에서 정련 또는 반경 확장 후 교집합을 비교합니다.';
    }else if(reference?.key===key){
      const r=d.policyIntersection=policyIntersection(reference.pairs,s.pairs);
      note.textContent=r.reason??('교집합 '+(100*r.coverage).toFixed(1)+'% · 기준 MAE '+r.baseline.toFixed(5)+
        ' → 후보 '+r.candidate.toFixed(5));
    }else note.textContent='같은 조건의 기준 표본이 없습니다. 전체 표본 저장을 켜고 정련과 반경 확장을 끈 채 먼저 계산하세요.';
  }
  function paint(){
    const choice=snapshot?.delta?mode.value:'cp',id=part.value;
    const absolute=choice==='absolute',min=absolute?0:choice==='cp'?-2:-.2,max=choice==='cp'?2:.2;
    const legend=$('flow-legend');
    legend.textContent=choice==='cp'?'표면 압력계수 Cp':absolute?'절대 차이 |ΔCp|':'세밀 − 거친 격자 ΔCp';
    legend.parentElement.setAttribute('aria-label',legend.textContent+' 색상 범례');
    legend.parentElement.querySelectorAll('.legend-ticks span').forEach((el,i)=>{
      el.textContent=Number((min+(max-min)*i/4).toFixed(3));
    });
    if(!snapshot) return;
    const field=choice==='cp'?snapshot:snapshot.delta;
    const s=snapshot.diagnostics.surfaceStudy,p=id?s?.byPart[id]:s;
    const metric=x=>Number.isFinite(x)?x.toFixed(5):'—';
    const plan=snapshot.diagnostics.pressureRefinement;
    $('wall-detail').textContent=p?[s.status==='incomparable'?'진단 전용 · 비교 불가':'','공통 면적 '+(100*p.coverage).toFixed(1)+'%',
      'MAE '+metric(p.mae),'편향 '+metric(p.bias),'P95 '+metric(p.p95),
      id&&p.wallD?'벽 '+p.wallD+'셀':'',
      id&&p.links!=null?'교점 '+p.links+' · 중간점 '+p.midpoints+'개':'',
      id&&p.expanded?'반경 확장 '+p.expanded+'개':'',
      p.count>p.valid?'무효 '+(p.count-p.valid)+'개':'',
      id&&p.links===0?'교점 누락':id&&p.links!=null&&p.links<5?'저표본':'',
      p.coverage<(id?0.9:0.95)?'공통 면적 부족':'',
      plan?.bufferOnly?'동일 벽 해상도 · 완충 재배치':'',
      plan?.budgetAttempts?.length?'메모리 예산 조정 · 선택 타일 '+plan.budgetAttempts[0].selected+' → '+plan.selected+'개':'',
      id&&p.contribution!=null?'오차 기여 '+(p.contribution*100).toFixed(1)+'%':''].filter(Boolean).join(' · '):'';
    const mask=field.surfaceValid.slice();
    if(id) for(const r of view.ranges()??[]) if(r.id!==id) mask.fill(0,r.start,r.end);
    view.update({...snapshot,mapMin:min,mapMax:max,surfaceValid:mask,Cp:absolute?field.absolute:field.Cp});
  }
  function update(data) {
    snapshot=data;
    compare(data);
    $('wall-map').hidden=!data?.delta;
    if(data?.delta){
      const last=part.value;
      part.replaceChildren(new Option('전체',''),...Object.keys(data.diagnostics.surfaceStudy.byPart).map(id=>new Option(id,id)));
      part.value=Object.hasOwn(data.diagnostics.surfaceStudy.byPart,last)?last:'';
    } else {
      part.replaceChildren();
      mode.value='cp';
    }
    paint();
  }
  mode.onchange=part.onchange=paint;
  $('wall-collision').onchange=()=>{
    $('wall-shift').disabled=$('wall-collision').value==='mrt';
    if($('wall-shift').disabled) $('wall-shift').checked=false;
  };
  function reset(){
    config=null;
    $('wall-levels').value='';
    protect.checked=expand.checked=refine.checked=false;
    protect.disabled=refine.disabled=radiusChoice.disabled=false;
    note.textContent='기존 격자 설정을 적용합니다.';
  }
  protect.onchange=()=>{
    if(protect.checked)refine.checked=true;
    refine.disabled=protect.checked;
  };
  expand.onchange=()=>{
    if(expand.checked)radiusChoice.value='0';
    radiusChoice.disabled=expand.checked;
  };
  $('wall-levels').onchange=()=>{
    const wake=$('wall-levels').value.startsWith('wake');
    protect.disabled=wake;
    if(wake)protect.checked=refine.checked=false;
    refine.disabled=wake||protect.checked;
  };
  $('wall-run').onclick=()=>{
    const selection=$('wall-levels').value;
    const wakeD=selection.startsWith('wake')?Number(selection.slice(4)):0;
    const d=wakeD?128:Number(selection),radius=Number($('wall-support').value);
    const collision=$('wall-collision').value;
    if(d*radius>8){
      note.textContent='복원 반경이 8셀을 초과합니다. 더 작은 반경을 선택하세요.';
      return;
    }
    if(d){
      const study={levels:d===256?[64,128,256]:[d/2,d],wakeD,planD:d>=128?256:128,
        support:radius?'physical':'cells',radiusOverD:radius||undefined,frame:$('wall-frame').checked?'curvature':'isotropic',
        collision:collision==='quarter'?'trt':collision,lambda:collision==='quarter'?.25:3/16,
        regularization:$('wall-regular').checked?1e-8:0,wallBackend:$('wall-backend').value,
        expand:expand.checked,refinement:protect.checked?'protected':refine.checked?'error':'geometry',audit:'full',exportPairs:$('wall-export').checked};
      config={study,population:$('wall-shift').checked?'shifted':'raw'};
      $('grid').value='adaptive';
      $('block-mode').value='direct';
      $('sparse').checked=true;
      $('backend').value='webgpu';
      $('finish').value='pressure';
      view.paint(false);
      note.textContent='요청한 벽면 격자 '+study.levels.join(' → ')+'셀'+(wakeD?' · 후류 '+wakeD+'셀':'');
    } else reset();
    run();
  };
  return {update,reset,get config(){return config;},
    get mapLabel(){return snapshot?.delta&&mode.value!=='cp'?mode.selectedOptions[0].textContent:null;}};
}
