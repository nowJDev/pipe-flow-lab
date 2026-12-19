// 현재 해석의 원시 수치로 대입식을 만들고 결측값과 편집 중인 조건을 구분한다.
import { metrics, fullDuration } from '../simulation/pipe/solver.js';
import { el } from './dom.js';

const fmt = n => Number.isFinite(n) ? String(+n.toPrecision(6)) : '—';

export function substitutions({ pipe, flow, draft }) {
  const rows = {};
  let status = '적용 조건';
  function add(id, label, operands, expression, value, unit = '', reason = '') {
    const valid = Number.isFinite(value) && operands.every(Number.isFinite);
    rows[id] = { status, label, operands, expression, value: valid ? value : null, unit, reason };
  }
  if (pipe) {
    const { field, settings, source, probe, simulationTimeS: time, lengthM: length } = pipe;
    const { rate, reach, mode } = settings;
    const metric = metrics[field];
    if (source && length > 0) {
      const s = source.u * length;
      add('range','고정 소스 s₀',[source.u,length],fmt(source.u) + ' × ' + fmt(length),s,'m');
      add('peak','소스 최댓값',[], '',settings.peak,metric.unit);
      if (mode === 'full') {
        add('left','왼쪽 a',[reach,s],fmt(reach) + ' × ' + fmt(s),reach*s,'m');
        add('right','오른쪽 b',[reach,length,s],fmt(reach) + ' × (' + fmt(length) + ' − ' + fmt(s) + ')',reach*(length-s),'m');
        add('duration','재생 시간',[rate],fullDuration + ' / ' + rate, fullDuration/rate,'s');
        add('progress','진행률',[time],fmt(time) + ' / ' + fullDuration + ' × 100',Math.min(1,time/fullDuration)*100,'%');
      } else {
        add('diffusion','표면 확산계수 Dₛ',[],'',metric.D,'m²/s');
        add('decay','감쇠율 β',[],'',metric.beta,'1/s');
        add('rate','모의 시간 배율',[rate],rate + ' × ' + metric.speed,rate*metric.speed,'배');
        add('time','경과한 모의 시간',[],'',time,'s');
      }
    } else add('range','고정 소스',[],'',null,'','위에서 배관 표면을 클릭하세요.');
    add('probe','마지막 조회점',[],probe ? fmt(probe.u*100) + '% · ' + fmt(probe.v*360) + '°' : '',
      probe?.value,metric.unit,'배관을 가리키거나 좌표를 입력하세요.');
    return rows;
  }

  const editing = draft?.dirty;
  status = editing ? '적용 전' : '적용 조건';
  const c = editing ? draft.conditions ?? draft.partial : flow?.appliedConditions;
  if (!c) {
    add('condition','운전 조건',[],'',null,'',editing ? draft.error : flow?.error || '적용할 조건을 확인하고 있습니다.');
    return rows;
  }
  const { speedMs: v, lengthM: d, nu, densityKgM3: rho, dynamicPressurePa: q, areaM2: a } = c;
  const physical = c.mode === 'physical';
  if (physical) {
    add('nu','동점성계수 ν',[c.mu,rho],fmt(c.mu) + ' / ' + fmt(rho),nu,'m²/s');
    add('re','레이놀즈수 Re',[v,d,nu],fmt(v) + ' × ' + fmt(d) + ' / ' + fmt(nu),c.reD);
    add('dynamic','동압 q∞',[rho,v],fmt(rho) + ' × ' + fmt(v) + '² / 2',q,'Pa');
    if (a) add('area','기준 면적 A',[],'',a,'m²');
  } else add('re','예제 Re',[],'',c.reD);
  if (editing) return rows;
  for (const level of c.levels ?? []) {
    add('tau'+level.d,level.d+'셀 · τ',[], '0.5 + 3 × ' + level.uLat + ' × ' + level.d + ' / ' + fmt(c.reD),level.tau);
    if (physical) add('dt'+level.d,level.d+'셀 · Δt',[],'',level.dtS,'s');
  }
  const { cp, loads } = flow;
  status = flow.stage === 'converged' ? '수렴' : flow.stage === 'limit' ? '미확정' : '계산 중';
  add('cp','선택점 Cp',[],'',cp,'','계산된 표면을 클릭하세요.');
  if (physical) add('delta','압력차 Δp',[cp,q],fmt(cp) + ' × ' + fmt(q),cp*q,'Pa','유효한 선택점이 필요합니다.');
  if (!c.requestLoads) return rows;
  status = {stable:'안정',preview:'미확정',unavailable:'산출 불가'}[loads?.state] ?? '수집 중';
  if (!loads?.coefficients) {
    add('load','벽 하중',[],'',null,'',loads?.reason || '평균 구간을 수집하고 있습니다.');
    return rows;
  }
  const interval = loads.startStep + '–' + loads.endStep + '회 평균';
  for (const [key, n] of Object.entries(loads.coefficients)) add(key,key,[],interval,n);
  if (physical && loads.dimensional) {
    for (const [key, name, coefficient] of [['drag','항력','Cd'],['lift','양력','Cl'],['side','횡력','Cs']]) {
      const k = loads.coefficients[coefficient];
      add(key,name,[k,q,a],[k,q,a].map(fmt).join(' × '),loads.dimensional[key+'N'],'N');
    }
    add('power','항력 동력',[],'',loads.dimensional.dragPowerW,'W');
  }
  return rows;
}

const lastDisplay = new WeakMap();

export function showValues(host, state, tab) {
  const rows = substitutions(tab === 'pipe' ? { pipe:state.pipe } : { flow:state.flow, draft:state.draft });
  const warning = tab === 'flow' ? (state.draft?.dirty ? state.draft.error : state.flow?.error) : state.pipe?.error;
  const lines = Object.values(rows).map(r => [
    r.label, r.value == null ? r.reason : (r.expression ? r.expression + ' = ' : '') + fmt(r.value) + ' ' + r.unit, r.status,
  ]);
  const key = JSON.stringify([warning,lines]);
  if (lastDisplay.get(host) === key) return;
  lastDisplay.set(host,key);
  host.replaceChildren(el('h4','현재 조건 대입'));
  if (warning) host.append(el('p',warning,'guide-error'));
  for (const [label,text,status] of lines) {
    const row = el('div',null,'guide-value');
    row.append(el('strong',label),el('span',text),el('small',status));
    host.append(row);
  }
}
