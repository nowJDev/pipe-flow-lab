// 표를 먼저 표시하고 차트가 준비되면 같은 데이터로 그래프를 그린다.
import { el, table } from './dom.js';
import { pipeSeries, performanceData, errors, validationData, ratio } from './evidence.js';

export function mountChart(host, data) {
  const title = { illustration: '이론 예시', recorded: '기록된 실험', current: '이번 검증' }[data.kind];
  const plot = el('div', null, 'guide-plot');
  const caption = title + ' · ' + data.setup;
  const source = [data.source, data.revision].filter(Boolean).join(' · ');
  host.append(el('h4', caption), el('small', source), plot, table(data.headers, data.rows), el('p', data.note));
  const values = data.series?.map(i => ({
    label: data.headers[i], data: data.rows.map(row => parseFloat(row[i])),
  })) ?? [{ label: '오차 / 허용값 (%)', data: data.normalized ?? data.rows.map(r => ratio(parseFloat(r[3]), parseFloat(r[4]))) }];
  let disposed = false, chart;
  if (values.some(v => v.data.some(Number.isFinite))) {
    import('chart.js/auto').then(({ default: Chart }) => {
      if (disposed) return;
      const canvas = el('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', caption + ' · 수치는 다음 표 참조');
      plot.append(canvas);
      const datasets = values.map((series,i) => ({
        ...series, borderColor: '#126655', backgroundColor: i ? '#4579a5' : '#16836d',
        maxBarThickness: 68, pointRadius: 4,
      }));
      if (!data.series) datasets.unshift({
        type:'line', label:'허용선 100%', data:data.rows.map(() => 100),
        pointRadius:2, borderColor:'#a53d23', borderDash:[6,4], borderWidth:2,
      });
      chart = new Chart(canvas, {
        type: data.type ?? 'bar',
        data: {
          labels: data.rows.map(r => r[0]),
          datasets,
        },
        options: { animation: false, maintainAspectRatio: false, scales: { y: { beginAtZero: true, title: { display: !data.series, text: '허용값 대비 비율 (%)' } } } },
      });
    }).catch(() => { if (!disposed) plot.replaceChildren(el('p', '그래프를 불러오지 못했습니다. 아래 표에서 값을 확인하세요.')); });
  } else plot.remove();
  return () => { disposed = true; chart?.destroy(); };
}

export function mount(host, tab) {
  const main = el('div'), live = el('div');
  const surface=el('p');
  host.append(main,surface,live);
  const release = [];
  let previous, lastCheck, liveChart;
  if (tab === 'flow') for (const data of [performanceData, errors]) release.push(mountChart(main, data));
  return {
    update({ pipe, check, flow }) {
      const s=flow?.surfaceStudy;
      surface.hidden=tab!=='flow'||!s;
      surface.textContent=surface.hidden?'':[(s.mode==='wall'?'벽면 추정':'공통 거리 진단')+' Cp',
        '공통 표본 '+s.commonCount+'/'+s.count,'평균 절대 차이 '+(s.mae?.toFixed(6)??'—'),s.reason??
        ({pass:'통과',fail:'미달',diagnostic:'벽면 판정 제외',incomparable:'비교 불가'})[s.status]].join(' · ');
      if (tab === 'pipe') {
        const local = pipe?.settings.mode === 'local';
        const key = local ? 'local' : pipe?.field ?? 'temperature';
        if (key === previous) return;
        previous = key;
        release.pop()?.();
        main.replaceChildren();
        if (local) main.append(el('p', '국소 확산은 이웃 네 면의 전달량과 기준값으로 돌아가는 손실에 따라 달라집니다. 아래 원리 모형에서 경계와 이웃을 선택해 보세요.'));
        else release.push(mountChart(main, pipeSeries(key)));
      } else if (lastCheck !== check || !live.firstChild) {
        lastCheck = check;
        liveChart?.();
        live.replaceChildren();
        if (check?.metrics?.length || check?.suiteStatus && check.rows?.some(row => row.metrics.length)) liveChart = mountChart(live, validationData(check));
        else live.append(el('h4','이번 검증'), el('p', check?.message || '위의 표준 유동 검증에서 사례를 선택해 실행하세요.'));
      }
    },
    dispose() { liveChart?.(); release.forEach(fn => fn()); },
  };
}
