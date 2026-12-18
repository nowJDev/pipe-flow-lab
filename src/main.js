// 장면 탭과 배관 계측값, 유선 재생 및 카메라 조작을 연결한다.
import './styles.css';
import { metrics, palette, pressureRange, reading, segments } from './demo-data.js';
import { createFlowView, createPipeView } from './scenes.js';

const select = (selector) => document.querySelector(selector);
const pipeContainer = select('#pipe-view');
const flowContainer = select('#flow-view');
const pipeMarker = select('#pipe-marker');
const pipeReset = select('#pipe-reset');
const flowReset = select('#flow-reset');
const play = select('#flow-play');
const tabList = select('.scene-tabs');
const tabs = [...tabList.querySelectorAll('[role="tab"]')].map((tab) => ({
  tab,
  panel: document.getElementById(tab.getAttribute('aria-controls')),
}));
const flowPanel = select('#flow-panel');
let flowView;
const metricButtons = [...document.querySelectorAll('[data-metric]')];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let metric = 'temperature';
let selected = segments[2];
let playing = !reducedMotion.matches;

const gradient = palette.map(([at, color]) => color + ' ' + at * 100 + '%').join(', ');
document.documentElement.style.setProperty('--heat-scale', 'linear-gradient(to right, ' + gradient + ')');

function createViewer(panel, controls, create) {
  try {
    return create();
  } catch (error) {
    panel.querySelector('canvas')?.remove();
    panel.querySelector('.view-error').hidden = false;
    controls.forEach((control) => { control.disabled = true; });
    console.error('3D 화면 초기화 실패', error);
    return undefined;
  }
}

function selectSegment(segment) {
  selected = segment;
  pipeView?.select(segment);
  updatePipeReading();
}

const pipeView = createViewer(pipeContainer, [pipeReset], () => createPipeView(pipeContainer, pipeMarker, selectSegment));
function selectFlowPressure(value) {
  select('#flow-reading-label').textContent = '선택 지점';
  select('#flow-reading').replaceChildren(value.toFixed(1) + ' ', makeText('small', 'Pa'));
}

function activateScene(activeTab) {
  for (const { tab, panel } of tabs) {
    const selected = tab === activeTab;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
  if (!flowPanel.hidden && !flowView && !play.disabled) {
    flowView = createViewer(flowContainer, [flowReset, play], () => createFlowView(flowContainer, selectFlowPressure));
  }
  updatePlayback();
}

function makeText(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

const segmentButtons = segments.map((segment) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.segment = segment.id;
  const name = makeText('span', segment.id + ' ' + segment.label);
  const value = document.createElement('strong');
  button.append(name, value);
  button.addEventListener('click', () => selectSegment(segment));
  select('#segments').append(button);
  return { segment, button, value };
});

function updatePipeReading() {
  for (const { segment, button, value } of segmentButtons) {
    button.setAttribute('aria-pressed', String(segment === selected));
    value.textContent = reading(segment, metric);
  }
  pipeMarker.textContent = reading(selected, metric);
  select('#pipe-reading').textContent = selected.id + ' ' + selected.label + ' ' + reading(selected, metric);
}

function updateMetric(nextMetric) {
  metric = nextMetric;
  const { label, unit, ticks } = metrics[metric];
  for (const button of metricButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.metric === metric));
  }
  select('#pipe-legend-title').replaceChildren(label + ' ', makeText('span', unit));
  select('#pipe-ticks').replaceChildren(...ticks.map((tick) => makeText('span', tick)));
  pipeView?.setMetric(metric);
  updatePipeReading();
}

function updatePlayback() {
  play.textContent = playing ? '일시정지' : '재생';
  play.setAttribute('aria-label', playing ? '유선 일시정지' : '유선 재생');
  flowView?.setPlaying(playing && !flowPanel.hidden && !document.hidden);
}

for (const { tab } of tabs) {
  tab.addEventListener('click', () => activateScene(tab));
}

tabList.addEventListener('keydown', (event) => {
  const current = tabs.findIndex(({ tab }) => tab === event.target);
  if (current < 0) return;
  const destinations = {
    ArrowLeft: (current + tabs.length - 1) % tabs.length,
    ArrowRight: (current + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  };
  const index = destinations[event.key];
  if (index === undefined) return;
  event.preventDefault();
  const { tab } = tabs[index];
  activateScene(tab);
  tab.focus();
});

metricButtons.forEach((button) => button.addEventListener('click', () => updateMetric(button.dataset.metric)));
pipeReset.addEventListener('click', () => pipeView?.reset());
flowReset.addEventListener('click', () => {
  flowView?.reset();
  select('#flow-reading-label').textContent = '상류 면 최대';
  select('#flow-reading').replaceChildren(pressureRange[1] + ' ', makeText('small', 'Pa'));
});
play.addEventListener('click', () => {
  playing = !playing;
  updatePlayback();
});
document.addEventListener('visibilitychange', updatePlayback);
reducedMotion.addEventListener('change', ({ matches }) => {
  playing = !matches;
  updatePlayback();
});

select('#flow-ticks').replaceChildren(...[0, 10, 20, 30, 40, 50].map((tick) => makeText('span', tick)));
pipeView?.select(selected);
updateMetric(metric);
updatePlayback();
