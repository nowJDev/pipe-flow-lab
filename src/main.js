// 장면 입력과 Worker 작업 세대를 관리하고 탭별 시점과 계산 상태를 보존한다.
import './styles.css';
import {capabilities} from './runtime-support.js';
import {assess,confidencePanel} from './guide/confidence.js';
import { nextTab } from './simulation/liquid/vessels.js';
import { createGuide } from './guide/index.js';
import { wallPanel } from './wall-panel.js';
import { gridSummary, surfaceName } from './dfg-controls.js';
import { validationPanel } from './validation-panel.js';
import { engineering, fmt } from './engineering.js';
import {densities} from './simulation/flow/arrow-time.js';
import { createFlowView, createPipeView } from './scenes.js';
import { pipeResearch } from './simulation/pipe/research.js';
import { metrics, sample, fullDuration } from './simulation/pipe/solver.js';
import { choices, geometryKey } from './simulation/flow/models.js';
import { normalize } from './simulation/flow/domain.js';
import { palette } from './simulation/palette.js';

const $ = id => document.getElementById(id);
const visible = panel => !document.hidden && !panel.hidden;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
document.documentElement.style.setProperty('--heat-scale', 'linear-gradient(to right, ' + palette.join(', ') + ')');

function createPipe() {
  const grid = { ns: 128, nphi: 64 };
  const panel = $('pipe-panel');
  const evidence=confidencePanel('pipe');
  const buttons = [...panel.querySelectorAll('[data-metric]')];
  const view = createPipeView($('pipe-view'), $('pipe-marker'), grid, setSource, point => {
    if(research.active)return research.probe(point?.x);
    hover = point;
    if (point) {
      state().probe = { u: point.x, v: point.y, via: 'pointer' };
      publish('probe');
    }
    probe();
  });
  let hover, worker, fields, jobId = 0, field = 'temperature';
  const state = () => fields[field];
  const options = panel.querySelector('.pipe-options');
  const settings = Object.fromEntries(Object.entries(metrics).map(([key, { base, peak }]) =>
    [key, { mode: 'full', rate: 1, reach: 1, base, peak }]));
  const format = value => value.toFixed(2) + ' ' + metrics[field].unit;
  const send = (type, data = {}) => worker?.postMessage({ type, jobId, field, ...data });

  const research=pipeResearch(panel,view,grid,send,event=>{
    if(!panel.hidden)$('guide-confidence').textContent=event.status;
    guide.update(event);
  });
  let lengthM, failure;
  function publish(kind) {
    if(research.active)return;
    const { revision, source, time, done, delayed, running, probe, ready } = state();
    if(kind!=='probe'){
      evidence(assess({channel:'pipe',jobId,revision,backend:'cpu',source,ready,field,running,done,error:failure,
        conditions:{preset:$('preset').value,field,source,...settings[field],unit:field==='pressureDemo'?'bar':'°C'},
        simulationTimeS:time,checks:ready?state().checks:null}));
    }
    guide.update({
      channel: 'pipe', kind, jobId, field, revision, lengthM, source, settings: settings[field],
      simulationTimeS: time, done, delayed, running, error: failure, ready,
      probe: probe && (!source || ready) ? { ...probe } : null,
    });
  }
  function sync() {
    view.resetQuality();
    if(research.active){
      send('setRunning',{running:false,visible:false});
      return;
    }
    publish('setRunning');
    const { running, source, done } = state();
    send('setRunning', { running: running && Boolean(source) && !done, visible: visible(panel) });
    $('pipe-play').textContent = done ? '다시 재생' : running ? '일시정지' : '재생';
    $('pipe-play').disabled = !source;
    $('clear').disabled = !source;
    if (!worker) return;
    $('pipe-status').textContent = !source ? '배관 표면을 클릭해 시작하세요.' : done ? '확산 완료' : running ? '확산 중' : '일시정지';
  }

  function probe() {
    const u = hover?.x ?? ($('coordinates').matches(':valid') ? $('length').valueAsNumber / 100 : NaN);
    const v = hover?.y ?? $('angle').valueAsNumber / 360;
    $('probe-value').textContent = Number.isFinite(u + v)
      ? format(sample(grid, state().values, u, v)) : '—';
  }
  function render() {
    const data = state();
    const { source, values, time, delayed } = data;
    const value = source && data.ready ? format(data.checks.source.value) : null;
    $('pipe-marker').textContent = value ?? '';
    $('pipe-reading').textContent = value ?? '—';
    const config = settings[field];
    const full = config.mode === 'full';
    const clock = full ? (time / config.rate).toFixed(1) + ' / ' + (fullDuration / config.rate).toFixed(1) + ' s'
      : time.toFixed(1) + ' s · ' + config.rate * metrics[field].speed + '×';
    $('pipe-time').textContent = clock + (delayed ? ' · 지연' : '');
    probe();
    view.update(values, config, source, field+':'+data.revision+':'+time);
  }

  function message({ data }) {
    if (data.jobId !== jobId) return;
    if (data.type === 'error') return fail(data);
    if (data.type === 'transportResult') return research.receive(data);
    if (data.type === 'geometryReady') {
      lengthM = data.lengthM;
      runtime.worker='생성 확인';
      describeRuntime();
      publish('geometryReady');
      return;
    }
    if (data.type !== 'pipeSnapshot') return;
    const current = fields[data.field];
    if (current.revision !== data.revision || data.simulationTimeS < current.time) return;
    if(data.mode!==settings[data.field].mode||data.axisRevision!==current.revision)return;
    const axis=data.axis??current.values.axis;
    if(data.values.length!==data.rows*grid.nphi||
      (data.mode==='full'?axis?.length!==data.rows:data.rows!==grid.ns))return fail({message:'배관 표본열이 일치하지 않습니다.'});
    const buffer = current.values.buffer;
    current.values = data.values;
    if(data.mode==='full')current.values.axis=axis;
    current.checks=data.checks;
    current.ready = true;
    current.time = data.simulationTimeS;
    current.delayed = data.delayed;
    current.done = data.done;
    if (data.field === field && !research.active) {
      publish('pipeSnapshot');
      render();
      if (data.done) sync();
    }
    worker.postMessage({ type: 'recycle', jobId, buffer }, [buffer]);
  }

  function coordinates() {
    const { u, v } = state().source ?? { u: 0.5, v: 0.25 };
    // 끝점과 인접한 소스도 Worker에 전달한 위치를 그대로 조회한다.
    $('length').value = 100 * u;
    $('angle').value = Math.min(360 * v % 360, Number($('angle').max));
  }
  function setSource(u, v) {
    if(research.active)return research.select(u,v);
    const current = state();
    current.revision++;
    current.time = 0;
    current.source = { u, v };
    current.values=new Float32Array(grid.ns*grid.nphi).fill(settings[field].base);
    current.probe = null;
    current.ready = false;
    hover = null;
    current.done = false;
    current.delayed = false;
    options.open = false;
    if (!worker) return configure(true);
    send('setSource', { u, v, revision: current.revision, settings: settings[field] });
    coordinates();
    sync();
    render();
    publish('setSource');
  }

  function reset() {
    const current = state();
    current.revision++;
    current.source = null;
    current.probe = null;
    current.ready = false;
    current.running = true;
    current.delayed = false;
    current.done = false;
    current.values=new Float32Array(grid.ns*grid.nphi).fill(settings[field].base);
    current.time = 0;
    send('reset', { revision: current.revision });
    publish('reset');
    sync();
    render();
  }
  function updateLabels() {
    $('rate-label').value = $('rate').value + '×';
    $('reach-label').value = $('reach').value + '%';
    $('peak').setCustomValidity($('peak').valueAsNumber <= $('base').valueAsNumber
      ? '최댓값은 최솟값보다 커야 합니다.' : '');
  }
  function choose(key) {
    if(research.active)return research.choose(key);
    field = key;
    const { label, unit } = metrics[key];
    const { base, peak, mode, rate, reach } = settings[key];
    $('diffusion').value = mode;
    $('reach-control').hidden = mode !== 'full';
    $('base').value = base;
    $('peak').value = peak;
    $('rate').value = rate;
    $('reach').value = Math.round(reach * 100);
    options.open = false;
    updateLabels();
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.metric === key));
    $('pipe-legend-title').textContent = label + ' · ' + unit;
    $('pipe-ticks').replaceChildren(...Array.from({ length: 5 }, (_, i) => {
      const span = document.createElement('span');
      span.textContent = +((base + (peak - base) * i / 4).toFixed(4));
      return span;
    }));
    coordinates();
    sync();
    render();
  }
  function applySettings() {
    const data = state();
    data.values.fill(settings[field].base);
    if (data.source) {
      data.running = true;
      setSource(data.source.u, data.source.v);
    }
    choose(field);
  }
  function fail(error) {
    worker?.terminate();
    worker = null;
    failure = error.message;
    publish('error');
    $('pipe-status').textContent = '계산 실패 · ' + error.message;
    if(research.active&&!panel.hidden)$('guide-confidence').textContent=$('pipe-status').textContent;
    $('pipe-retry').hidden = false;
  }
  function configure(retry = false) {
    jobId++;
    hover = null;
    const presetId = $('preset').value;
    lengthM = failure = undefined;
    if (!retry) {
      fields = Object.fromEntries(Object.entries(settings).map(([key, config]) => [key, {
        values: new Float32Array(grid.ns * grid.nphi).fill(config.base), revision: 0, time: 0, running: true,
      }]));
    }
    for (const data of Object.values(fields)) {
      data.probe = null;
      data.ready = false;
    }
    publish('configure');
    if (!retry) view.preset(presetId);
    $('pipe-retry').hidden = true;
    try {
      worker ??= new Worker(new URL('./simulation/pipe/pipe.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = message;
      worker.onerror = fail;
      send('configure', { ...grid, presetId });
      for (const [key, current] of Object.entries(fields)) {
        if (current.source) {
          current.time = 0;
          current.done = false;
          send('setSource', { field: key, settings: settings[key], ...current.source, revision: current.revision });
        }
      }
      if(research.active){sync();research.calculate();}
      else choose(field);
    } catch (error) { fail(error); }
  }

  buttons.forEach(button => button.onclick = () => choose(button.dataset.metric));
  $('preset').onchange = () => configure();
  $('diffusion').onchange = () => {
    if($('diffusion').value==='transport'){
      options.open=false;
      guide.select('transport');
      research.setActive(true,field);
      sync();
      return;
    }
    if(research.active){
      research.setActive(false);
      guide.select('pipe');
      if(settings[field].mode===$('diffusion').value)return choose(field);
    }
    settings[field].mode = $('diffusion').value;
    applySettings();
  };
  $('settings').oninput = updateLabels;
  $('settings').onsubmit = event => {
    event.preventDefault();
    Object.assign(settings[field], {
      rate: $('rate').valueAsNumber, reach: $('reach').valueAsNumber / 100,
      base: $('base').valueAsNumber, peak: $('peak').valueAsNumber,
    });
    applySettings();
  };
  options.onkeydown = event => {
    if (event.key === 'Escape') {
      options.open = false;
      options.querySelector('summary').focus();
    }
  };
  $('pipe-retry').onclick = () => configure(true);
  $('coordinates').oninput = () => {
    if(research.active)return research.probe();
    hover = null;
    state().probe = $('coordinates').matches(':valid') ? {
      u: $('length').valueAsNumber / 100, v: $('angle').valueAsNumber / 360, via: 'keyboard',
    } : null;
    publish('probe');
    probe();
  };
  $('coordinates').onsubmit = event => {
    event.preventDefault();
    setSource($('length').valueAsNumber / 100, $('angle').valueAsNumber / 360);
  };
  $('pipe-reset').onclick = view.reset;
  $('pipe-play').onclick = () => {
    const data = state();
    if (data.done) return setSource(data.source.u, data.source.v);
    data.running = !data.running;
    sync();
  };
  $('clear').onclick = reset;
  configure();
  function readProbe(info) {
    if (info.jobId !== jobId || info.field !== field || info.revision !== state().revision) return null;
    return sample(grid, state().values, info.probe.u, info.probe.v);
  }
  return { sync, readProbe, dispose() { worker?.terminate(); view.dispose(); } };
}

function bindCompass(commit) {
  const compass = $('compass');
  const degrees = $('degrees');
  let drag, confirmed = 270;
  function preview(value) {
    degrees.value = normalize(value);
    compass.style.setProperty('--angle', degrees.value + 'deg');
    compass.setAttribute('aria-valuenow', degrees.value);
    compass.setAttribute('aria-valuetext', degrees.value + '도에서 유입');
  }
  function apply(value) {
    confirmed = Number.isFinite(value) ? normalize(value) : confirmed;
    preview(confirmed);
    commit(confirmed);
  }
  function point(event) {
    const rect = compass.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) >= 3) preview(Math.atan2(x, -y) * 180 / Math.PI);
  }
  compass.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    drag = event.pointerId;
    compass.setPointerCapture(drag);
    point(event);
  };
  compass.onpointermove = event => { if (drag === event.pointerId) point(event); };
  compass.onpointerup = event => {
    if (drag !== event.pointerId) return;
    point(event);
    drag = undefined;
    apply(degrees.valueAsNumber);
  };
  compass.onlostpointercapture = () => { drag = undefined; preview(confirmed); };
  compass.onkeydown = event => {
    const step = event.shiftKey ? 15 : 1;
    const keys = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step,
      Home: -confirmed, End: 359 - confirmed };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    apply(confirmed + keys[event.key]);
  };
  degrees.onchange = () => apply(degrees.valueAsNumber);
  degrees.onkeydown = event => { if (event.key === 'Enter') apply(degrees.valueAsNumber); };
  preview(confirmed);
}


function createFlow() {
  const panel = $('flow-panel');
  const evidence=confidencePanel('flow');
  let check;
  let runConditions;
  function showConfidence(){
    if(!snapshot)return;
    snapshot.confidence=assess({...snapshot,channel:'flow',requested:runConditions,
      conditions:{...snapshot.diagnostics.applied,model:runConditions?.modelId,geometryKey:snapshot.geometryKey,
        physical:snapshot.diagnostics.appliedConditions,angle,unit:'Cp'}},{check,jobId});
    evidence(snapshot.confidence);
  }
  const view = createFlowView($('flow-view'), (value, cp = null) => {
    $('flow-reading').textContent = value==null?'표면 클릭':value+' · '+(wall.mapLabel??surfaceName(snapshot?.diagnostics?.surfaceStudy))+' · '+angle+'° 유입';
    report('pick', { cp:wall.mapLabel?null:cp, jobId: snapshot?.jobId ?? jobId });
  });
  let jobId = 0, modelId, angle = 270, worker, snapshot, playing = !reducedMotion.matches;
  function report(kind, data) {
    guide.update({ channel:'flow', kind, jobId, ...data });
  }
  const play = $('flow-play');
  const backend = $('backend'), resolution = $('resolution'), finish = $('finish');
  const labels = { cpu: 'CPU', basic: '기본', medium: '중간', high: '고급', veryHigh: '매우 높음' };
  const geometry = $('geometry'), parts = $('parts'), meshNote = $('mesh-note');
  let resumeFlow=false,planEpoch=0;
  const density=$('arrow-density'),count=$('arrow-count'),relative=$('arrow-relative');
  let seedCount=8,lineRevision=0,autoDensity=320;
  function arrowNote(){
    const n=snapshot?.seedCount??seedCount;
    const motion=relative.checked&&(!snapshot||snapshot.lineSpeedRatio)?'유입 대비 상대 속력':'균일 진행';
    $('arrow-note').textContent='유선 '+n*n+'개 × 최대 '+count.value+'개 · '+motion+
      (n!==seedCount?' · 다음 속도장에서 갱신':'');
  }
  function applyDensity(){
    const preset=densities[density.value==='auto'?autoDensity:density.value];
    if(preset){
      count.value=preset[1];
      if(seedCount!==preset[0]){
        seedCount=preset[0];
        lineRevision++;
        worker?.postMessage({type:'traceLines',jobId:snapshot?.jobId??jobId,planEpoch,lineRevision,seedCount});
      }
    }
    view.configureArrows(count.valueAsNumber,relative.checked);
    arrowNote();
  }
  $('flow-view').addEventListener('displayquality',event=>{
    const next=[108,216,320][event.detail];
    if(autoDensity===next)return;
    autoDensity=next;
    if(density.value==='auto')applyDensity();
  });
  count.oninput=()=>{view.resetQuality();density.value='custom';applyDensity();};
  density.onchange=relative.onchange=()=>{view.resetQuality();applyDensity();};
  applyDensity();
  const wall=wallPanel(view,()=>start(angle,true));
  const validation=validationPanel((caseId,engine,options)=>{
    view.lockQuality(true);
    resumeFlow=!['converged','limit'].includes(snapshot?.status);
    if (resumeFlow) report('cancel', { cp:null, loads:null, appliedConditions:null });
    worker?.postMessage({type:'cancel',jobId});
    jobId++;
    if(resumeFlow) $('flow-status').textContent='검증 중 · 일반 해석 대기';
    submit({type:'validate',caseId,options,backend:engine,jobId,visible:visible(panel)});
  },()=>finishValidation({status:'cancelled'}), event => {
    check=event.kind==='validationResult'||event.kind==='cancel'?event:null;
    guide.update({channel:'check', ...event});
    showConfidence();
  });

  function finishValidation(result) {
    worker?.postMessage({type:'cancel',jobId});
    jobId++;
    view.lockQuality(false);
    validation.display(result);
    if(resumeFlow) start(angle,true);
  }

  function submit(data) {
    if(data.type==='start'){
      const {modelId,airFromDeg,enabledParts,requestedBackend,requestedGrid,requestedQuality,
        conditions,population,surfaceMode,gridPolicy,requestedGeometry}=data;
      runConditions={modelId,airFromDeg,enabledParts,requestedBackend,requestedGrid,requestedQuality,
        conditions,population,surfaceMode,gridPolicy,requestedGeometry};
    }
    try {
      worker ??= new Worker(new URL('./simulation/flow/flow.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage=message;
      worker.onerror=fail;
      worker.postMessage(data);
    } catch(error) {fail(error);}
  }

  const loads=engineering(()=>start(angle,true), event => guide.update({channel:'draft', ...event}));
  let rendered, vertices;
  function show(enabled) {
    const key = geometryKey(modelId,enabled);
    if (key === rendered) return;
    vertices = view.model(modelId,enabled);
    rendered = key;
    view.paint(!finish.hidden && finish.value === 'paint');
  }
  const selectedParts = () => Array.from(parts.querySelectorAll('input:checked'),el=>el.value);
  function describe(data) {
    show(data.appliedGeometry==='detail' ? selectedParts() : undefined);
    const labels = choices[modelId];
    const text = [];
    if (data.counts) {
      text.push(data.appliedGrid==='local' ? '국소 '+data.minD+'→'+data.maxD+'셀' : '균일 '+data.maxD+'셀',
        '상세 경계 '+data.boundaryLinks+'개', '중간점 대체 '+data.fallbackLinks+'개 ('+(100*data.fallbackLinks/data.boundaryLinks).toFixed(1)+'%)');
      for (const [key,value] of Object.entries(data.counts)) {
        if (labels[key]) text.push(labels[key]+' '+value);
      }
      if (data.unresolvedIds.length) {
        const missing=data.unresolvedIds.map(id=>{
          const key=id.replace(/\d+$/,'');
          return (labels[key] ?? '외피')+' '+(Number(id.slice(key.length))+1);
        });
        text.push('교점 없음 · '+missing.join(', '));
      }
      const info = Object.entries(data.hitsById).map(([id,n])=>id+' '+n);
      if (data.allocatedBytes) info.unshift((data.backend==='cpu'?'CPU ':'GPU ')+(data.allocatedBytes/2**20).toFixed(1)+' MiB');
      if (data.blockCounts) for (const g of data.blockCounts) info.push(g.D+'셀 활성 '+g.active+' / '+g.allocated);
      if(data.fluxVariant) info.unshift('격자면 '+data.fluxVariant);
      meshNote.title = info.join(' · ');
    } else text.push('기존 외피');
    if (!data.counts && data.unresolvedParts.length) text.push('격자 해상도 부족으로 제외한 부품 '+data.unresolvedParts.map(p=>labels[p]).join(', '));
    meshNote.textContent = text.join(' · ');
  }
  const cacheKey = 'pipe-flow-lab.performance';
  let profile, blocked = '';
  try { profile = JSON.parse(localStorage.getItem(cacheKey)); } catch { /* 메모리만 사용 */ }
  function cache(value) {
    profile = value;
    try {
      if (value) localStorage.setItem(cacheKey, JSON.stringify(value));
      else localStorage.removeItem(cacheKey);
    } catch { /* 저장 차단 시에도 현재 세션에서 재사용 */ }
  }
  const grid=$('grid');
  let preferredGrid=grid.value, uniformQuality=resolution.value;
  function options(note) {
    const cpu = backend.value === 'cpu';
    const limited = cpu || Boolean(blocked);
    // 비활성화된 선택에는 실제 요청값을 보이고, 제약이 풀릴 때 이전 선택을 복원한다.
    if(!grid.disabled)preferredGrid=grid.value;
    if(!resolution.disabled)uniformQuality=resolution.value;
    grid.value=limited?'uniform':preferredGrid;
    grid.disabled=limited;
    const local = !parts.hidden && grid.value!=='uniform';
    resolution.value=limited?'basic':local?'high':uniformQuality;
    resolution.disabled=limited||local;
    $('flow-population-label').hidden=local;
    $('surface-label').hidden=parts.hidden;
    $('wall-study').hidden=parts.hidden||$('surface-mode').value!=='wall'||cpu||Boolean(blocked);
    $('surface-distance-label').hidden=parts.hidden||$('surface-mode').value!=='offset';
    $('block-label').hidden=!local||grid.value==='256';
    $('sparse-label').hidden=!local;
    $('measure').disabled = cpu;
    $('device-note').textContent = cpu ? 'CPU는 균일 격자와 기본 품질로 계산합니다.' : note || '';
    return local;
  }
  function sync() {
    view.resetQuality();
    play.textContent = playing ? '유선 일시정지' : '유선 재생';
    play.setAttribute('aria-label', play.textContent);
    const paint = !finish.hidden && finish.value === 'paint';
    play.disabled = paint;
    view.setPlaying(playing && visible(panel) && !paint);
    worker?.postMessage({ type: 'setVisible', jobId, visible: visible(panel) });
  }
  function fail(error) {
    worker?.terminate();
    worker = null;
    view.lockQuality(false);
    if(validation.running) return finishValidation({status:'fail',reason:error.message});
    evidence(assess({channel:'flow',jobId,error:error.message}));
    report('error', { error:error.message, code:error.code, cp:null, loads:null, appliedConditions:null });
    loads.clear();
    showEvidence(null);
    snapshot = null;
    wall.update(null);
    view.update(null);
    $('flow-status').textContent = '계산 실패 · ' + error.message;
    $('engine').textContent = '계산 중단';
    $('coverage').textContent = '—';
    $('coverage').title = '';
    $('quality').textContent = '입력 조건을 유지했습니다.';
    $('flow-retry').hidden = ['conditions','unsupported'].includes(error.code);
  }
  function message({ data }) {
    if(data.type==='newLines'){
      if(snapshot&&data.planEpoch===planEpoch&&data.steps===snapshot.steps&&
          data.lineRevision===lineRevision&&data.seedCount===seedCount&&snapshot.jobId===data.jobId){
        const {lineOffsets,linePositions,lineSpeedRatio}=data;
        Object.assign(snapshot,{lineOffsets,linePositions,lineSpeedRatio,seedCount,lineRevision});
        wall.update(snapshot);
        arrowNote();
      }
      return;
    }
    if (data.jobId !== jobId) return;
    if(data.type==='linesUnavailable')return arrowNote();
    if(validation.running) {
      if(data.type==='validationProgress') validation.progress(data);
      if(data.type==='validationResult') finishValidation(data);
      if(data.type==='error') finishValidation({status:'fail',reason:data.message});
      return;
    }
    if (data.type === 'error') {
      if (!data.recoverable || blocked) return fail(data);
      cache(null);
      blocked = data.message+' · CPU 기본으로 다시 계산합니다. 다시 측정으로 GPU를 재시도할 수 있습니다.';
      return start(angle, true, false, blocked);
    }
    if (data.type === 'measuring') {
      report('measuring', {});
      $('flow-status').textContent = '성능 측정 중 · ' + (data.stage === 'cpu' ? 'CPU' : 'WebGPU ' + labels[data.stage]);
      return;
    }
    if ((data.planEpoch??0)<planEpoch) return;
    if(data.type==='studyRejected'&&snapshot){
      view.lockQuality(false);
      snapshot.status='limit';
      snapshot.diagnostics.rows=data.rows;
      snapshot.diagnostics.rejection=data.reason;
      $('flow-status').textContent='비교 불가 · 이전 격자 유지';
      $('wall-note').textContent=data.reason;
      report('studyRejected',{stage:'limit',rejection:data.reason});
      showEvidence(snapshot.diagnostics);
      showConfidence();
      return;
    }
    if (data.type === 'selected') {
      if((data.planEpoch??0)>planEpoch) {
        planEpoch=data.planEpoch;
        snapshot=null;
        wall.update(null);
        $('progress').value=0;
        $('coverage').textContent='—';
        $('elapsed').textContent='';
        $('quality').textContent='새 격자 계산 중';
        evidence(assess({channel:'flow',jobId,planEpoch,status:'running'}));
        view.update(null);
        loads.clear();
      }
      if(!data.applied?.study)view.lockQuality(false);
      describe(data);
      showEvidence(data);
      const { geometryKey, appliedConditions, backend, appliedGrid, maxD, blockCounts, fluxVariant, reason, maxSteps } = data;
      report('selected', { planEpoch, geometryKey, appliedConditions, backend, appliedGrid, maxD,
        applied:data.applied,blockCounts, fluxVariant, reason, maxSteps, stage:'initializing', steps:0 });
      loads.selected(data.appliedConditions);
      $('condition').textContent='· Re '+fmt(data.appliedConditions.reD)+' · '+angle+'° 유입';
      const { nx, ny, nz } = data;
      if (data.invalidate) cache(null);
      else if (data.profile) cache(data.profile);
      if (data.unavailable) {
        cache(null);
        blocked = data.reason + ' 다시 측정으로 GPU를 재시도할 수 있습니다.';
        // 국소 격자에서는 숨겨진 균일 격자 분포가 CPU 대체 계산과 다를 수 있다.
        if(data.applied.population!==$('flow-population').value)return start(angle,true,false,blocked);
      }
      options(blocked || data.reason || (data.appliedGrid==='local' ? '국소 격자는 계산에 수십 초가 걸릴 수 있습니다.' : data.quality==='veryHigh' ? '24셀 계산은 3초 이상 걸릴 수 있습니다.' : ''));
      $('engine').textContent = (data.backend === 'cpu' ? 'CPU' : 'WebGPU') + ' · ' + labels[data.quality]
        + (data.appliedGrid==='local'?' · 국소 '+data.maxD+' · 활성 ':' · '+[nx,ny,nz].join(' × ')+' · ') + data.activeCells.toLocaleString('ko-KR') + '셀';
      $('progress').max = data.maxSteps;
      $('iterations').textContent = '0 / ' + data.maxSteps;
      $('flow-status').textContent = '유동 초기화 중';
      return;
    }
    if (data.type === 'flowSnapshot' && (data.geometryKey!==rendered || data.Cp.length!==vertices
        || data.surfaceValid.length!==vertices || data.lineOffsets.at(-1)*3>data.linePositions.length)) return;
    if (data.steps < $('progress').value) return;
    loads.render(data);
    report(data.type, { planEpoch,stage:data.status ?? data.stage, steps:data.steps, residual:data.residual,
      ...(data.diagnostics?{surfaceStudy:data.diagnostics.surfaceStudy,accuracy:data.diagnostics.accuracy}:{}),loads:data.loads });
    $('elapsed').textContent = (data.elapsedMs / 1000).toFixed(2) + ' s';
    $('progress').max = data.status === 'converged' ? data.steps : data.maxSteps;
    $('progress').value = data.steps;
    $('iterations').textContent = data.status === 'converged'
      ? data.steps + '회' : data.steps + ' / ' + data.maxSteps;
    if (data.type !== 'flowSnapshot') return;
    const previous = snapshot;
    snapshot = data;
    const levels=data.diagnostics.applied?.study?.levels;
    if(levels&&(data.status==='limit'||data.status==='converged'&&data.diagnostics.maxD===levels.at(-1)))view.lockQuality(false);
    showConfidence();
    wall.update(data);
    arrowNote();
    if (previous) {
      const { Cp, surfaceValid, lineOffsets, linePositions, lineSpeedRatio } = previous;
      const arrays = { Cp, surfaceValid, lineOffsets, linePositions, lineSpeedRatio };
      worker.postMessage({ type: 'recycle', jobId, planEpoch:previous.planEpoch, arrays }, Object.values(arrays).map(v => v.buffer));
    }
    $('flow-status').textContent = { initializing: '유동 초기화 중', running: '계산 중', converged: '수렴', limit: '미수렴 미리보기' }[data.status];
    showEvidence(data.diagnostics);
    const { coverage, thin, saturated } = data.diagnostics;
    $('coverage').textContent = (100 * coverage).toFixed(1) + '%';
    const study=data.diagnostics.surfaceStudy;
    $('coverage').title = study?'유효 면적 '+study.validAreaD2.toFixed(5)+' / '+study.areaD2.toFixed(5)+' D²':'전체 ' + data.diagnostics.total + ' · 내부 ' + data.diagnostics.buried
      + ' · 노출 ' + data.diagnostics.exposed + ' · 유효 ' + data.diagnostics.valid;
    $('quality').textContent = (modelId === 'plane' && !data.diagnostics.counts ? '얇은 단면 두께 보정 · ' : coverage < 0.85 || thin ? '해상도 낮음 · ' : '')
      + '잔차 ' + data.residual.toExponential(1) + ' · 유량 차이 ' + (100 * data.fluxImbalance).toFixed(2)
      + '% · 색 포화 ' + saturated;
  }

  function showEvidence(info){
    const box=$('grid-evidence');
    box.textContent=info?gridSummary(info):'';
    $('save-flow').hidden=!info?.timing||!['limit','converged'].includes(snapshot?.status);
    box.hidden=!box.textContent;
  }

  $('save-flow').onclick=()=>{
    if(!snapshot)return;
    const {Cp,surfaceValid,lineOffsets,linePositions,lineSpeedRatio,delta,...data}=snapshot;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify({schemaVersion:data.diagnostics.requested?.study?'4.0':'3.0',modelId,angle,...data},null,2)],{type:'application/json'}));
    link.download='flow-'+modelId+'-'+angle+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };

  function start(deg, force = false, remeasure = false, recovery = '') {
    const id = $('model').value;
    if (!force && id === modelId && angle === deg) return;
    if(validation.running){view.lockQuality(false);validation.display({status:'cancelled',reason:'일반 해석 조건 변경'});}
    worker?.postMessage({ type: 'cancel', jobId });
    jobId++;
    angle = deg;
    planEpoch=0;
    showEvidence(null);
    check=null;
    evidence(assess({channel:'flow',jobId,status:'running'}));
    report('start', { modelId:id, angle, requestedBackend:backend.value, recovery });
    snapshot = null;
    wall.update(null);
    loads.clear();
    if (modelId !== id) {
      loads.reset(id);
      modelId = id;
      finish.hidden = !['car', 'plane'].includes(id);
      $('geometry-label').hidden = finish.hidden;
      parts.replaceChildren();
      for (const [key,name] of Object.entries(choices[id] ?? {})) {
        const label = document.createElement('label');
        const box = document.createElement('input');
        Object.assign(box,{type:'checkbox',value:key,checked:true});
        label.append(box,name);
        parts.append(label);
      }
    }
    const detail = !finish.hidden && geometry.value === 'detail';
    parts.hidden = !detail;
    $('grid-label').hidden = !detail;
    const local = options(blocked);
    meshNote.hidden = finish.hidden;
    meshNote.title = '';
    meshNote.textContent = detail ? '삼각형 경계 준비 중' : '기존 외피';
    show(detail ? selectedParts() : undefined);
    view.update(null);
    sync();
    $('elapsed').textContent = '';
    $('engine').textContent = '장치 확인 중';
    $('flow-retry').hidden = true;
    $('flow-status').textContent = '유동 초기화 중';
    $('progress').max = 1800;
    $('progress').value = 0;
    $('iterations').textContent = '';
    $('condition').textContent = '· ' + angle + '° 유입';
    $('coverage').textContent = '—';
    $('coverage').title = '';
    $('quality').textContent = '고체 경계와 유동장 계산 중';
    const surfaceMode=detail?$('surface-mode').value:'vertex';
    const distance=Number($('surface-distance').value);
    const block=local&&$('grid').value!=='256'?$('block-mode').value:'box';
    const study=local&&!blocked&&backend.value!=='cpu'&&surfaceMode==='wall'&&$('grid').value==='adaptive'?wall.config?.study:undefined;
    view.lockQuality(Boolean(study));
    submit({ type: 'start', jobId, seedCount, lineRevision, schemaVersion:study?'4.0':'3.0',surfaceMode,study,reduceFlux:!!study,
        distancesOverD:surfaceMode==='offset'?[...new Set([distance,.75/64,1/64,1.25/64])]:undefined,
        blockMode:block==='box'?'box':'tiles',dispatch:block==='indirect'?'indirect':'direct',
        population:study?wall.config.population:local?'raw':$('flow-population').value,conditions:loads.input, modelId, airFromDeg: angle, visible: visible(panel),
        requestedGeometry:detail?'detail':'standard', enabledParts:selectedParts(),
        requestedBackend: backend.value, requestedGrid:local?'local':'uniform',
        gridPolicy:local&&$('grid').value==='adaptive'?'adaptive':'fixed',
        sparse:local&&$('sparse').checked,
        maxD:study?study.levels.at(-1):local?($('grid').value==='adaptive'?128:Number($('grid').value)):undefined, requestedQuality:resolution.value, cachedProfile: profile,
        remeasure, recovery: Boolean(blocked) });
  }

  bindCompass(start);
  $('model').onchange = () => start(angle);
  function retry() {
    blocked = '';
    cache(null);
    start(angle, true, true);
  }
  $('flow-retry').onclick = retry;
  $('measure').onclick = retry;
  backend.onchange = () => {
    if (blocked && backend.value === 'webgpu') retry();
    else start(angle, true);
  };
  $('grid').onchange=$('surface-mode').onchange=$('block-mode').onchange=$('sparse').onchange=()=>{
    wall.reset();
    start(angle,true);
  };
  $('flow-population').onchange = $('surface-distance').onchange = parts.onchange = geometry.onchange = resolution.onchange = () => start(angle, true);
  finish.onchange = () => {
    view.paint(finish.value === 'paint');
    sync();
  };
  $('flow-reset').onclick = view.reset;
  play.onclick = () => { playing = !playing; sync(); };
  reducedMotion.onchange = event => { playing = !event.matches; sync(); };
  start(angle);
  sync();
  return { sync, dispose() { worker?.terminate(); view.dispose(); } };
}

// 공유 메모리 격리, 브라우저 API와 실제로 생성한 자원을 따로 표시한다.
const runtime={worker:typeof Worker==='function'?'API 있음':'미지원',webgl:'확인 중'};
const diagnostics=document.createElement('details');
diagnostics.id='runtime-support';
const heading=document.createElement('summary'),runtimeText=document.createElement('p');
heading.textContent='실행 환경 확인';
diagnostics.append(heading,runtimeText);
$('camera-help').append(diagnostics);
function describeRuntime(){
  const {gpu,shared}=capabilities(globalThis);
  runtimeText.textContent=[
    '보안 컨텍스트 '+(globalThis.isSecureContext?'예':'아니요'),
    '페이지 격리 '+(globalThis.crossOriginIsolated?'예':'아니요'),
    '공유 메모리 '+(shared?'API 있음':'미지원'),
    'Worker '+runtime.worker,'WebGL 2 '+runtime.webgl,
    'WebGPU '+(gpu?'API 있음':'미지원')
  ].join(' · ')+'. 실제 계산 장치와 대체 사유는 각 실험에서 확인하세요. 병렬 CPU는 기존 PBF에서만 대조합니다.';
}
function createViewer(panel, create) {
  try {
    const viewer=create();
    runtime.webgl='생성 확인';
    describeRuntime();
    return viewer;
  }
  catch (error) {
    panel.querySelector('canvas')?.remove();
    runtime.webgl='장면 초기화 실패';
    describeRuntime();
    diagnostics.open=true;
    const warning=panel.querySelector('.view-error');
    warning.hidden=false;
    warning.textContent='3D 장면을 열 수 없습니다. WebGL 2 지원과 브라우저 그래픽 가속 설정을 확인하고 새로고침하세요. 아래의 계산 원리와 조작 안내는 계속 볼 수 있습니다.';
    for (const control of panel.querySelectorAll('button, select, input')) control.disabled = true;
    console.error('3D 화면 초기화 실패', error);
  }
}

const guide = createGuide($('algorithm-guide'), info => pipe?.readProbe(info));
guide.select('pipe');
const pipe = createViewer($('pipe-panel'), createPipe);
let flow, liquid, loading, disposed = false;
const tabs = [...document.querySelectorAll('.scene-tabs [role=tab]')];
function sync() {
  pipe?.sync();
  flow?.sync();
  liquid?.sync();
}
function activate(active) {
  for (const tab of tabs) {
    const selected = tab === active;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  const key = active.id.split('-')[0];
  const transport=key==='pipe'&&$('diffusion').value==='transport';
  guide.select(transport?'transport':key);
  $('guide-confidence').textContent=transport?$('pipe-status').textContent:$(key+'-confidence')?.querySelector('summary')?.title??'';
  if (key === 'flow' && !$('flow-play').disabled) flow ??= createViewer($('flow-panel'), createFlow);
  if (key === 'liquid' && !liquid && !loading) {
    loading = import('./simulation/liquid/index.js').then(({createLiquid}) => {
      const panel = $('liquid-panel');
      if (!disposed && !panel.hidden) {
        liquid = createViewer(panel, () => createLiquid(panel, event => guide.update(event)));
        liquid?.sync();
      }
    }).catch(error => { $('l-status').textContent = '액체 화면 로드 실패 · ' + error.message; })
      .finally(() => { loading = null; });
  }
  sync();
}
for (const tab of tabs) {
  tab.onclick = () => activate(tab);
  tab.onkeydown = event => {
    const next = tabs[nextTab(tabs.indexOf(tab),event.key,tabs.length)];
    if (!next) return;
    event.preventDefault();
    activate(next);
    next.focus();
  };
}
document.addEventListener('visibilitychange', sync);
window.addEventListener('pageshow', e => { if (e.persisted) sync(); });
window.addEventListener('pagehide', event => {
  if (event.persisted) return liquid?.sync(false);
  disposed = true;
  guide.dispose();
  pipe?.dispose();
  flow?.dispose();
  liquid?.dispose();
});
