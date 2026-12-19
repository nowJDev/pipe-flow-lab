// 원통 시험의 격자·정밀도 조합을 제한하고 각 격자의 오차를 화면과 해설에 제공한다.
const $=key=>document.getElementById('dfg-'+key);
const val=key=>$(key).value;
export function dfgOptions(gpu){
  const solver={lattice:val('lattice').toLowerCase(),collision:val('collision').toLowerCase(),
    lambda:Number(val('lambda')),accumulation:gpu?val('sum'):'plain',storage:gpu?'mixed':val('storage'),
    wallRule:val('wall'),inletRule:val('inlet'),probeRule:val('probe'),uLat:Number(val('speed'))};
  return {solver,profile:val('profile'),gridList:val('grids').split(',').map(Number),
    repeats:Number(val('repeat')),stopT:val('time')==='auto'?undefined:Number(val('time'))};
}

export function setDfgControls(active,gpu){
  const panel=$('options');
  panel.hidden=!active;
  if(!active)return;
  const two=val('lattice')==='D2Q9',target=val('profile')==='target';
  $('collision').querySelector('option:last-child').disabled=two;
  if(two&&val('collision')==='MRT')$('collision').value='TRT';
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
  if(info.planHistory?.length)text.push('검사 이력  '+info.planHistory.map(p=>p.d+'셀'+
    (p.missing?.length?' (누락 '+p.missing.join(', ')+')':p.low?.length?' (저표본)':'')).join(' → '));
  const focus=info.flowRefinement;
  if(focus)text.push(focus.d+'셀 유동장 정련  '+(focus.skipped?'예산 초과로 생략':focus.candidates+'개 후보 중 '+focus.selected+'개 반영'));
  if(info.lowSampleIds?.length)text.push('교점 1~4개  '+info.lowSampleIds.join(', '));
  if(info.hitsById)text.push('부품별 교점  '+Object.entries(info.hitsById)
    .filter(([k])=>/mirror|spoiler|pylon|flap/i.test(k)).map(([id,n])=>id+' '+n).join(' · '));
  if(info.fallbackLinks)text.push('경계 보간 대체  '+info.fallbackLinks+'개');
  if(info.allocatedBytes){
    const mb=x=>(x/2**20).toFixed(1)+' MiB';
    text.push('GPU 메모리  '+mb(info.allocatedBytes)+(info.sparse?' · 희소 저장 (조밀 '+mb(info.denseBytes)+')':''));
  }
  const a=info.accuracy;
  if(a){
    const fmt=x=>Number.isFinite(x)?x.toFixed(6):'—';
    text.push('격자 비교  '+[a.fromD&&a.toD?a.fromD+'→'+a.toD+'셀':'',a.pass?'목표 충족':a.reason||'목표 미달',
      'ΔCd '+fmt(a.deltaCd),'ΔCl '+fmt(a.deltaCl),'Cp 평균 절대 차이 '+fmt(a.cpMAE),'후류 '+fmt(a.wakeMAE)].filter(Boolean).join(' · '));
  }
  return text.join('\n');
}
