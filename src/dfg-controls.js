// 원통 시험의 격자·정밀도 조합을 제한하고 각 격자의 오차를 화면과 해설에 제공한다.
const $=key=>document.getElementById('dfg-'+key);
const val=key=>$(key).value;
export function dfgOptions(gpu){
  const solver={lattice:val('lattice').toLowerCase(),collision:val('collision').toLowerCase(),
    lambda:Number(val('lambda')),accumulation:gpu?val('sum'):'plain',storage:gpu?'mixed':val('storage'),
    wallRule:val('wall'),inletRule:val('inlet'),probeRule:val('probe'),uLat:Number(val('speed'))};
  const extended=val('population')==='shifted'||val('force')==='centered'||val('wall')==='conservative';
  if(extended)Object.assign(solver,{population:val('population'),forceMode:val('force')});
  return {schemaVersion:solver.uLat===.01||solver.wallRule==='bfl2'?'4.0':extended?'3.0':'2.0',solver,profile:val('profile'),gridList:val('grids').split(',').map(Number),
    repeats:Number(val('repeat')),stopT:val('time')==='auto'?undefined:Number(val('time'))};
}

export function setDfgControls(active,gpu){
  const panel=$('options');
  panel.hidden=!active;
  if(!active)return;
  const two=val('lattice')==='D2Q9',target=val('profile')==='target';
  const bfl2=$('wall').querySelector('option[value="bfl2"]');
  if(two&&!bfl2)$('wall').add(new Option('양쪽 거리 2차 BFL','bfl2'));
  if(!two&&bfl2)bfl2.remove();
  $('speed').options[2].disabled=val('profile')==='legacy';
  if($('speed').selectedOptions[0].disabled)$('speed').value='0.02';
  const shifted=val('population')==='shifted';
  $('collision').querySelector('option:last-child').disabled=two||shifted;
  if((two||shifted)&&val('collision')==='MRT')$('collision').value='TRT';
  for(const option of $('grids').options){
    const ds=option.value.split(',').map(Number);
    option.disabled=target&&ds[0]<40||!two&&ds.includes(160);
  }
  if($('grids').selectedOptions[0].disabled)$('grids').value='40';
  $('time').options[0].disabled=val('profile')!=='legacy';
  if($('time').selectedOptions[0].disabled)$('time').value='160';
  document.getElementById('sum-label').hidden=!gpu;
  document.getElementById('storage-label').hidden=gpu;
  document.getElementById('lambda-label').hidden=val('collision')!=='TRT';
  const {gridList,stopT}=dfgOptions(gpu);
  $('note').textContent=[
    stopT?'공통 무차원 시각 '+stopT+' · 마지막 10개 구간의 안정성까지 검사합니다.':'각 격자의 최초 안정 시점을 비교합니다.',
    '전체는 요청한 모든 격자, 최세밀은 '+gridList.at(-1)+'셀 판정입니다.',
    !gpu||gridList.at(-1)>=80?'고해상도 또는 CPU 시험은 수십 분 이상 걸릴 수 있습니다.':'',
  ].filter(Boolean).join(' ');
}

export function gridSummary(info){
  if(!info)return '';
  const text=[];
  const label={pass:'통과',fail:'미달',incomparable:'비교 불가'};
  if(info.wakeD>info.maxD)text.push('벽 '+info.maxD+'셀 · 후류 '+info.wakeD+'셀');
  if(info.rows){
    const metric=x=>Number.isFinite(x)?x.toFixed(5):'—';
    for(const row of info.rows) {
      text.push([row.d+'셀',row.stable==null?'':row.stable?'시간 안정':'미수렴',
        row.wallStatus&&'벽면 '+label[row.wallStatus],row.mae!=null?'MAE '+metric(row.mae):'',
        row.loadStatus?'하중 '+label[row.loadStatus]:'',row.Cd!=null?'Cd '+metric(row.Cd)+' · Cl '+metric(row.Cl):'',
        row.reason].filter(Boolean).join(' · '));
      if(row.levelAreas)text.push('벽 소유 격자별 유효/노출 면적  '+row.levelAreas.map(r=>
        r.d+'셀 '+r.valid.toFixed(4)+'/'+r.area.toFixed(4)+' D²').join(' · '));
    }
    text.push('벽면 목표 ≤ 0.01 · 전체 면적 ≥ 95% · 부품별 ≥ 90% · 공학 실험 미검증');
  }
  const plan=info.refinementPlan;
  if(plan)text.push(plan.maxD+'셀 계획 · '+plan.reason+' · 선택 '+plan.selected+'/'+plan.candidates);
  if(info.surfaceMs!=null)text.push('표면 처리 '+Math.round(info.surfaceMs)+' ms');
  if(info.interfaceBalance?.length)text.push('계면 질량 불일치 누적 절댓값 (보정 후)  '+
    info.interfaceBalance.map(v=>v.parentD+'→'+v.childD+' '+v.absolute[2].toExponential(2)).join(' · '));
  if(info.planHistory?.length)text.push('검사 이력  '+info.planHistory.map(p=>p.d+'셀'+
    (p.missing?.length?' (누락 '+p.missing.join(', ')+')':p.low?.length?' (저표본)':'')).join(' → '));
  const extra=info.pressureRefinement;
  if(extra)text.push(extra.d+'셀 압력 정련  '+(extra.skipped?'예산 초과로 생략':extra.candidates+'개 후보 중 '+extra.selected+'개 추가'));
  const focus=info.flowRefinement;
  if(focus)text.push(focus.d+'셀 유동장 정련  '+(focus.skipped?'예산 초과로 생략':focus.candidates+'개 후보 중 '+focus.selected+'개 반영'));
  if(info.lowSampleIds?.length)text.push('교점 1~4개  '+info.lowSampleIds.join(', '));
  if(info.hitsById)text.push('부품별 교점  '+Object.entries(info.hitsById)
    .filter(([k])=>/mirror|spoiler|pylon|flap/i.test(k)).map(([id,n])=>id+' '+n).join(' · '));
  if(info.fallbackLinks)text.push('경계 보간 대체  '+info.fallbackLinks+'개');
  if(info.allocatedBytes){
    const mb=x=>(x/2**20).toFixed(1)+' MiB';
    const device=info.applied?.backend==='cpu'?'CPU':'GPU';
    text.push(device+' 메모리  '+mb(info.allocatedBytes)+(info.sparse?' · 희소 저장 (조밀 '+mb(info.denseBytes)+')':''));
  }
  const {applied,blockStats,timing,surfaceStudy:s}=info;
  if(applied)text.push('세대 '+info.planEpoch+' · '+(applied.population==='shifted'?'이동 분포':'기본 분포')+
    (applied.blockMode==='tiles'?' · 다중 블록 '+applied.dispatch:'')+' · '+(s?surfaceName(s):'정점 Cp'));
  if(blockStats?.length)text.push('활성 블록  '+blockStats.map(b=>b.d+'셀 '+b.blocks+'/'+b.candidates).join(' · '));
  if(timing)text.push('첫 표시 '+Math.round(timing.firstMs)+' ms · 누적 '+Math.round(timing.totalMs)+' ms'+
    (timing.readBytes!=null?' · 읽기 '+(timing.readBytes/2**20).toFixed(2)+' MiB':'')+(timing.interrupted?' · 시간 비교 제외':''));
  const a=info.accuracy;
  if(a){
    const fmt=x=>Number.isFinite(x)?x.toFixed(6):'—';
    text.push('정점 격자 비교  '+[a.fromD&&a.toD?a.fromD+'→'+a.toD+'셀':'',a.pass?'목표 충족':a.reason||'목표 미달',
      'ΔCd '+fmt(a.deltaCd),'ΔCl '+fmt(a.deltaCl),'Cp 평균 절대 차이 '+fmt(a.cpMAE),'후류 '+fmt(a.wakeMAE)].filter(Boolean).join(' · '));
  }
  if(s){
    const f=n=>Number.isFinite(n)?n.toFixed(6):'—';
    const status={diagnostic:'거리 진단 전용',pass:'통과',fail:'미달',incomparable:'비교 불가'};
    text.push(surfaceName(s)+' · '+status[s.status]+' · 유효 '+s.valid+'/'+s.count+' · 공통 '+s.commonCount+
      ' · 면적 '+f(s.commonAreaD2)+' / '+f(s.areaD2)+' D² ('+(100*s.coverage).toFixed(1)+'%)',
      'Cp 평균 절대 차이 '+f(s.mae)+' · 편향 '+f(s.bias)+' · 95백분위 '+f(s.p95));
    if(s.reason)text.push(s.reason);
    if(s.gpu)text.push('벽면 계산 '+(s.gpu.used?'WebGPU · CPU 최대 차이 '+(s.gpu.maxCpError?.toExponential(2)??'—'):'CPU '+(s.gpu.reason??'')));
    if(s.gpu?.reductionReason)text.push(s.gpu.reductionReason);
    if(s.mode==='offset')text.push('모든 거리에 공통인 표본  '+(s.perDistance??[]).map(x=>
      x.distanceOverD+'D '+f(x.strict?.mae)+' ('+(x.strict?.commonCount??0)+'개)').join(' · '));
    const gaps=Object.entries(s.byPart).filter(([,p])=>!p.valid||p.valid<p.count||p.coverage<.9);
    if(gaps.length)text.push('부품별 유효/노출 (공통)  '+gaps.map(([id,p])=>id+' '+p.valid+'/'+p.count+' ('+(p.commonCount??0)+')').join(' · '));
  }
  return text.filter(Boolean).join('\n');
}

export function surfaceName(study){
  return study?.mode==='wall'?'벽면 추정 Cp':study?.mode==='offset'?'공통 거리 '+study.distanceOverD+'D Cp':'정점 Cp';
}
