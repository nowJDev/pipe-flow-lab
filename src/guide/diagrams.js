// 고정 Mermaid 원본에서만 도식과 대체 목록을 만든다.
import { projectProgress } from './progress.js';
import { el, button } from './dom.js';

let library, serial = 0;

export function describe(raw) {
  const nodes = [...raw.matchAll(/\b([PDFL][A-Z][a-z]+)[\[{]"([^"]+)"/g)].map(([, id, label]) => [id, label]);
  return {
    title: raw.match(/accTitle: (.+)/)[1],
    description: raw.match(/accDescr: (.+)/)[1],
    nodes,
    source: raw + '\n' + nodes.map(([id]) => 'class ' + id + ' step-' + id).join('\n'),
  };
}

export async function render(draw, current) {
  try {
    const { svg } = await draw();
    return current() ? svg : null;
  } catch { return null; }
}

export async function renderDiagram(host, key, current, redraw) {
  const sources = {
    liquid: () => import('./diagrams/liquid.mmd?raw'),
    pipe: () => import('./diagrams/pipe.mmd?raw'),
    transport: () => import('./diagrams/transport.mmd?raw'),
    flow: () => import('./diagrams/flow.mmd?raw'),
    device: () => import('./diagrams/device.mmd?raw'),
  };
  const { default: raw } = await sources[key]();
  if (!current()) return;
  const { title, description, nodes, source } = describe(raw);
  const status = el('strong', '계산 순서');
  status.setAttribute('role', 'status');
  const detail = el('div');
  const list = el('ol');
  for (const [id, label] of nodes) {
    const row = el('li', label);
    row.dataset.step = id;
    row.append(el('span'));
    list.append(row);
  }
  const figure = el('div', null, 'guide-scroll');
  figure.tabIndex = 0;
  figure.setAttribute('aria-label', title);
  const info = el('div');
  info.append(status, detail, list);
  const wrap = el('div', null, 'guide-diagram');
  wrap.append(figure, info);
  host.append(el('h4', title), el('p', description), wrap);

  redraw();
  const svg = await render(async () => {
    library ??= Promise.all([import('@mermaid-js/mermaid-base'), import('@mermaid-js/diagram-flowchart')])
      .then(async ([{ default: api }, { default: flowchart }]) => {
        await api.registerPlugins([flowchart]);
        api.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral',
          flowchart: { nodeSpacing: 20, rankSpacing: 32 } });
        return api;
      }).catch(error => { library = null; throw error; });
    const api = await library;
    if (!current()) return {};
    return api.render('guide-' + key + '-' + (++serial), source);
  }, current);
  if (!current()) return;
  if (svg) {
    figure.innerHTML = svg;
    const graph = figure.querySelector('svg');
    const width = graph.viewBox.baseVal.width;
    graph.style.width = '100%';
    graph.style.minWidth = Math.ceil(width * .87) + 'px';
    graph.style.maxWidth = width + 'px';
    graph.style.height = 'auto';
    const jump = button('현재 단계 보기', () => center(figure, true));
    info.insertBefore(jump, list);
  } else {
    figure.append(el('p', '그림을 불러오지 못해 계산 순서를 글로 표시합니다.'),
      button('그림 다시 시도', () => { host.replaceChildren(); mountOne(host, key, current, redraw); }));
  }
  redraw();
}

function mountOne(container, key, current, redraw) {
  renderDiagram(container, key, current, redraw).catch(() => {
    if (current()) container.replaceChildren(button('흐름도 다시 시도', () => {
      container.replaceChildren();
      mountOne(container, key, current, redraw);
    }));
  });
}

function center(figure, active) {
  const node = (active && figure.querySelector('[data-phase=current]')) || figure.querySelector('.node');
  if (!node) return;
  const rect = node.getBoundingClientRect(), area = figure.getBoundingClientRect();
  figure.scrollLeft += rect.left + rect.width/2 - area.left - figure.clientWidth/2;
  if (active) figure.scrollTop += rect.top + rect.height/2 - area.top - figure.clientHeight/2;
}

function highlight(container, result) {
  const status = container.querySelector('strong');
  if (!status) return;
  const { active, completed, skipped, outcome, detail } = result;
  if (status.textContent !== outcome) status.textContent = outcome;
  status.nextElementSibling.textContent = detail;
  for (const row of container.querySelectorAll('[data-step]')) {
    const id = row.dataset.step;
    const flag = active.includes(id) ? 'current' : completed.includes(id) ? 'done' : skipped.includes(id) ? 'skip' : '';
    if (flag === 'current') {
      if (!row.hasAttribute('aria-current')) row.setAttribute('aria-current','step');
    } else row.removeAttribute('aria-current');
    const label = flag === 'current' ? ' · ' + outcome : flag === 'done' ? '✓ 완료' : flag === 'skip' ? '생략' : '';
    if (row.lastChild.textContent !== label) row.lastChild.textContent = label;
    const node = container.querySelector('.step-' + id);
    if (node && node.dataset.phase !== flag) node.dataset.phase = flag;
  }
}

export function mount(host, tab, current, state) {
  const containers = {};
  const observed = new WeakSet();
  const resize = new ResizeObserver(entries => {
    for (const {target} of entries) center(target, false);
  });
  function redraw() {
    const paths = projectProgress(tab==='flow' ? {flow:state.flow, draft:state.draft}
      : tab==='liquid' ? {liquid:state.liquid || {}} : {[tab]:state[tab]});
    for (const result of paths) highlight(containers[result.diagram], result);
    for (const graph of host.querySelectorAll('.guide-scroll > svg')) {
      const figure = graph.parentElement;
      if (!observed.has(figure)) {
        observed.add(figure);
        resize.observe(figure);
      }
    }
  }
  for (const key of tab === 'flow' ? ['flow', 'device'] : [tab]) {
    const container = el('div', null, 'guide-graph');
    containers[key] = container;
    host.append(container);
    mountOne(container, key, current, redraw);
  }
  return { update:redraw, dispose() { resize.disconnect(); } };
}
