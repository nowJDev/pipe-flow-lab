// 상세 벽면 연구 조건과 부품별 격자 차이 지도를 관리한다.
const $=id=>document.getElementById(id);
export function wallPanel(view,run) {
  const mode=$('wall-map-mode'),part=$('wall-part'),note=$('wall-note');
  let config,snapshot;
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
    $('wall-detail').textContent=p?[s.status==='incomparable'?'진단 전용 · 비교 불가':'','공통 면적 '+(100*p.coverage).toFixed(1)+'%',
      'MAE '+metric(p.mae),'편향 '+metric(p.bias),'P95 '+metric(p.p95),
      id&&p.contribution!=null?'오차 기여 '+(p.contribution*100).toFixed(1)+'%':''].filter(Boolean).join(' · '):'';
    const mask=field.surfaceValid.slice();
    if(id) for(const r of view.ranges()??[]) if(r.id!==id) mask.fill(0,r.start,r.end);
    view.update({...snapshot,mapMin:min,mapMax:max,surfaceValid:mask,Cp:absolute?field.absolute:field.Cp});
  }
  function update(data) {
    snapshot=data;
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
    $('wall-refine').disabled=false;
    note.textContent='기존 격자 설정을 적용합니다.';
  }
  $('wall-levels').onchange=()=>{
    const wake=$('wall-levels').value.startsWith('wake');
    $('wall-refine').disabled=wake;
    if(wake) $('wall-refine').checked=false;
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
        refinement:$('wall-refine').checked?'error':'geometry',audit:'full',exportPairs:$('wall-export').checked};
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
