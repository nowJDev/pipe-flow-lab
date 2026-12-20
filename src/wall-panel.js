// 상세 벽면 연구 조건과 부품별 격자 차이 지도를 관리한다.
import { projectPolicy } from './simulation/flow/surface-samples.js';
import { policyMask } from './simulation/flow/wall-series.js';
const $=id=>document.getElementById(id);
export function wallPanel(view,run) {
  const mode=$('wall-map-mode'),part=$('wall-part'),note=$('wall-note');
  const protect=$('wall-protect'),expand=$('wall-expand'),refine=$('wall-refine'),radiusChoice=$('wall-support');
  let config,snapshot,reference;
  function compare(data) {
    const d=data?.diagnostics,s=d?.surfaceStudy,study=d?.applied?.study;
    if(!study||!s?.pairs||data.status!=='converged'||d.maxD!==study.levels.at(-1))return;
    const {refinement,expand,...fixed}=study;
    const key=JSON.stringify([d.deviceId,d.geometryKey,d.appliedConditions,d.applied.population,fixed,
      s.fromD,s.toD,s.sampleVersion,s.steps]);
    const id=refinement==='geometry'?(expand?'C':'A'):refinement==='protected'?(expand?'D':'B'):'기타';
    if(s.status==='incomparable'){
      note.textContent='정책 비교 불가 · '+(s.reason??'유효 면적 부족');
      return;
    }
    const layout=d.rows.map(r=>r.planId).join('|');
    if(id==='A')reference={key,sets:{},plans:{}};
    if(reference?.key!==key){
      note.textContent='같은 조건의 기준 표본이 없습니다. 전체 표본 저장을 켜고 정련과 반경 확장을 끈 채 먼저 계산하세요.';
      return;
    }
    const {sets,plans}=reference;
    sets[id]=s.pairs.map(({id,partId,side,areaD2,pointD,deltaCp})=>({id,partId,side,areaD2,pointD,deltaCp}));
    plans[id]=layout;
    if(id==='A'){
      note.textContent='기준 A 표본 보관 · 같은 조건에서 B 보호, C 반경 확장, D 두 설정을 비교합니다.';
      return;
    }
    if(id!=='기타'){delete sets['기타'];delete plans['기타'];}
    const batch=id==='기타'?{A:sets.A,기타:sets['기타']}:sets;
    const mismatch=id!=='기타'&&((plans.C&&plans.C!==plans.A)||(plans.B&&plans.D&&plans.B!==plans.D));
    const result=mismatch?{status:'incomparable',reason:'정책별 배치 불일치 · 같은 배치로 재실행하세요.'}:policyMask(batch);
    if(result.commonIds)data.delta=projectPolicy(data.Cp.length,s.pairs,result.commonIds);
    d.policyIntersection={...result,policy:id,plans:{...plans},baseline:result.mae?.A,candidate:result.mae?.[id]};
    note.textContent=result.reason??('교집합 '+(100*result.coverage).toFixed(1)+'% · MAE '+
      Object.entries(result.mae).map(([policy,v])=>policy+' '+v.toFixed(5)).join(' · ')+' · 단일 실행');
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
    const s=snapshot.diagnostics.surfaceStudy;
    const comparison=snapshot.diagnostics.policyIntersection;
    const metrics=choice!=='cp'&&comparison?.metrics?.[comparison.policy];
    const partStats=id?metrics?.byPart?.[id]:metrics;
    const p=partStats?{...(id?s.byPart[id]:s),...partStats}:id?s?.byPart[id]:s;
    const metric=x=>Number.isFinite(x)?x.toFixed(5):'—';
    const plan=snapshot.diagnostics.pressureRefinement;
    $('wall-detail').textContent=p?[s.status==='incomparable'?'진단 전용 · 비교 불가':'',(partStats?'정책 교집합 ':'공통 면적 ')+(100*p.coverage).toFixed(1)+'%',
      'MAE '+metric(p.mae),'편향 '+metric(p.bias),'P95 '+metric(p.p95),
      !id&&snapshot.diagnostics.displayOnlyParts?.length?'표시 전용 · '+snapshot.diagnostics.displayOnlyParts.join(', '):'',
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
