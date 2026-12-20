// 이론 예시와 고정 실측, 이번 검증의 표·그래프 데이터를 구분한다.
const record = { kind: 'recorded', source: 'docs/flow-detail/engineering-results.md', revision: 'c32ad19' };
const labels = { pass: '통과', fail: '실패', incomparable: '비교 불가', cancelled: '중단' };

export const ratio = (error, tolerance) =>
  Number.isFinite(error) && Number.isFinite(tolerance) && tolerance > 0 ? error / tolerance * 100 : null;

export function pipeSeries(field) {
  const temp = field !== 'pressureDemo';
  const unit = temp ? '°C' : 'bar';
  return {
    kind: 'illustration', revision: '536eafe', source: 'README.md',
    setup: '전체 확산 100% · 기본 ' + (temp ? '온도' : '압력 분포') + ' · 한쪽 끝까지의 정상 축 방향 값',
    headers: ['소스에서 잰 거리', '분포 (' + unit + ')'],
    rows: [0,25,50,75,100].map(x => [x + '%', (temp ? 20 : 1) + (temp ? 60 : 4) * (1 - x / 100)]),
    type: 'line', series: [1],
    note: 'q = 1 − x로 구한 이론 예시입니다. 중간점의 기존 브라우저 확인값은 50 °C와 3 bar입니다. 둘레 보정과 고정 셀, 설정에 따라 실제 값은 달라집니다.',
  };
}

export const performanceData = {
  ...record,
  setup: 'WebGPU 격자면 교환 · 수렴까지 걸린 시간(초) · 중앙값과 범위',
  headers: ['모델', '기준 (초)', '특화 (초)', '단축률'],
  rows: [
    ['자동차','24.555 (24.518~24.776)','17.678 (17.627~17.842)','28.0%'],
    ['비행기','21.633 (21.508~32.005)','15.907 (15.815~25.770)','26.5%'],
  ],
  series: [1,2],
  note: 'Windows · Chrome 159 헤드리스 · RTX 3070 · 상세 부품 전체 · 유입 45° · 바깥 16셀 / 국소 128셀. 예열 후 다섯 쌍을 측정했고 일부는 다른 GPU 시험과 겹쳤습니다. 단축률은 반올림 전 중앙값으로 구했습니다. 두 경로 모두 GPU에서 실행했습니다.',
};

export const errors = {
  ...record,
  setup: 'DFG 2D-1 원통 · Re 20 · 허용 오차 대비 실제 오차(%)',
  headers: ['항목', '기준', '측정', '오차', '허용', '오차 종류', '판정'],
  rows: [
    ['40셀 Cd',5.57953523384,5.645911,'1.18963%','5%','상대','통과'],
    ['40셀 Cl',0.010618948146,0.0110298,0.00041089,0.002,'절대','통과'],
    ['40셀 압력차 (Pa)',0.11752016697,0.118905,'1.17864%','5%','상대','통과'],
    ['40셀 유량 차이','0%','0.2010%','0.2010%p','0.5%p','절대','통과'],
    ['10셀 Cl',0.010618948146,'0.0144720',0.003853,0.002,'절대','실패'],
  ],
  note: '100%가 허용선입니다. 10셀 양력 오차는 허용값을 넘었고 압력차가 단조롭게 변하지 않아 격자 수렴 지수(GCI)를 구하지 못했습니다. 별도 자동차 시험은 45°·16셀에서 미러 교점이 누락돼 16개 중 15개만 비교했습니다. 장치 간 일치나 기준해 비교로 실제 풍동 성능을 확정할 수 없습니다.',
};

const number = n => Number.isFinite(n) ? String(+n.toPrecision(6)) : '—';
export function metricRow(m) {
  const error = n => m.errorKind === 'relative' && Number.isFinite(n) ? number(n * 100) + '%' : number(n);
  return [m.id, number(m.reference), number(m.value), error(m.error), (m.strict ? '< ' : '≤ ') + error(m.tolerance),
    m.errorKind === 'relative' ? '상대' : '절대', m.unit,
    [labels[m.status], m.reason].filter(Boolean).join(' · ')];
}

export function gradeLabel(check) {
  return check.suiteStatus ? ['전체 '+labels[check.suiteStatus],check.finestStatus&&'최세밀 '+labels[check.finestStatus]].filter(Boolean).join(' · ')
    : labels[check.status];
}

export function validationData(check) {
  const metrics=check.suiteStatus&&check.rows?.length
    ? check.rows.flatMap(row=>row.metrics.map(m=>({...m,id:row.d+'셀 '+m.id}))) : check.metrics;
  const studies=Object.entries(check.gridSeries??{}).flatMap(([id,groups])=>groups.map(g=>
    id+' '+g.grids.join('/')+'셀 · '+(g.reason??('GCI '+number(g.fine*100)+'% · 연속 판정 '+labels[g.consistency]))));
  return {
    kind: 'current', source: check.caseId, revision: check.caseVersion,
    setup: [check.label, check.backend, gradeLabel(check), check.reason].filter(Boolean).join(' · '),
    headers: [...errors.headers.slice(0,6), '단위', '판정'],
    rows: metrics.map(metricRow),
    normalized: metrics.map(m => m.status === 'incomparable' ? null : ratio(m.error, m.tolerance)),
    note: [...(check.rows??[]).filter(r=>r.reasons?.length).map(r=>r.d+'셀 '+r.reasons.join(' · ')),...studies,'100%는 허용선입니다. 허용값이 0이거나 비교할 수 없는 항목은 표에서 확인하세요. 개별 항목과 전체 판정은 다를 수 있습니다.'].join(' / '),
  };
}

// 장치 선택과 무관한 표시 설정을 별도로 설명한다.
export function displayEvidence(level,automatic,reason,p95){
  return [automatic?'자동':'수동', ['절약','일반','고급'][level],reason,
    p95!=null?'P95 '+p95.toFixed(1)+' ms':''].filter(Boolean).join(' · ');
}
