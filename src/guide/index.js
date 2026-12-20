// 활성 탭의 해설을 구성하고 보이는 단원에만 최신 값을 전달한다.
import './guide.css';
import { accept } from './progress.js';
import { contentFor, selection } from './content.js';
import { el, button } from './dom.js';

const chapters = [
  ['concept', '핵심 원리', (host, tab) => {
    const { terms, limit } = contentFor(tab);
    const list = el('dl');
    for (const [name, description] of terms) list.append(el('dt', name), el('dd', description));
    host.append(list, el('p', limit, 'guide-limit'));
  }],
  ['steps', '계산 순서', () => import('./diagrams.js')],
  ['math', '수식과 변수', () => import('./equations.js')],
  ['evidence', '검증과 한계', () => import('./charts.js')],
  ['explore', '원리 모형', () => import('./explorers.js')],
];

export function createGuide(root, readProbe) {
  const view = selection();
  const nav = root.querySelector('nav');
  const body = root.querySelector('#guide-chapters');
  const cleanups = [];
  const visible = new Set();
  const state = {};

  let timer, last = 0;
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (document.hidden) return;
    last = performance.now();
    for (const refresh of visible) refresh();
  }
  document.addEventListener('visibilitychange', flush);

  function clear() {
    clearTimeout(timer);
    timer = null;
    for (const release of cleanups.splice(0)) release();
    visible.clear();
    body.replaceChildren();
    nav.replaceChildren();
  }

  function select(tab) {
    if (!view.select(tab)) return;
    clear();
    const current = view.generation();
    const content = contentFor(tab);
    root.querySelector('h2').textContent = content.title;
    root.querySelector('#guide-lead').textContent = content.lead;
    const back = root.querySelector('#guide-back');
    const tabId = (tab === 'transport' ? 'pipe' : tab) + '-tab';
    back.href = '#' + tabId;
    back.onclick = event => {
      event.preventDefault();
      document.getElementById(tabId).focus({ preventScroll: true });
      window.scrollTo(0, 0);
    };
    const sections = tab === 'transport' ? chapters.slice(0, 2) : chapters;
    sections.forEach(([id, title, mount], i) => {
      const part = el('section');
      part.id = 'guide-' + id;
      part.tabIndex = -1;
      const anchor = el('a', title);
      anchor.href = '#' + part.id;
      nav.append(anchor);
      const heading = el('h3', title);
      heading.prepend(el('span', '0' + (i + 1)));
      const host = el('div', null, 'guide-body');
      part.append(heading, host);
      body.append(part);
      if (!i) return mount(host, tab);

      let instance, shown = false;
      const refresh = () => {
        try {
          if (id === 'math' && tab === 'pipe' && state.pipe?.probe) {
            state.pipe.probe.value = readProbe(state.pipe);
          }
          instance?.update?.(state);
        }
        catch {
          instance?.dispose?.();
          instance = null;
          host.replaceChildren(button('해설 다시 불러오기', () => { host.replaceChildren(); show(true); }));
        }
      };
      async function show(active) {
        if (!current()) return;
        shown = active;
        if (!active) {
          visible.delete(refresh);
          instance?.show?.(false);
          return;
        }
        visible.add(refresh);
        if (!instance) {
          instance = {};
          try {
            const module = tab==='liquid' && id!=='steps' ? await import('./liquid.js') : await mount();
            if (!current()) return;
            instance = module.mount(host, tab, current, state, id);
          } catch {
            if (!current()) return;
            instance = null;
            host.replaceChildren(button('해설 다시 불러오기', () => { host.replaceChildren(); show(true); }));
            return;
          }
        }
        instance?.show?.(shown);
        if (shown) refresh();
      }
      const observer = window.IntersectionObserver && new IntersectionObserver(entries => show(entries.at(-1).isIntersecting));
      if (observer) observer.observe(host);
      else host.append(button(title + ' 열기', () => { host.replaceChildren(); show(true); }));
      cleanups.push(() => { observer?.disconnect(); instance?.dispose?.(); });
    });
  }

  return {
    select,
    update(event) {
      if (!accept(state,event) || !visible.size || document.hidden) return;
      const continuous = ['sample','probe','pick','pipeSnapshot','progress','flowSnapshot','validationProgress'].includes(event.kind)
        && !event.done && !['converged','limit'].includes(event.stage);
      const delay = last + 100 - performance.now();
      if (continuous && delay > 0) timer ??= setTimeout(flush, delay);
      else flush();
    },
    dispose() { document.removeEventListener('visibilitychange', flush); view.select(null); clear(); },
  };
}
