// 검증된 화면 이벤트만 받아 관측 가능한 단계와 완료·생략 경로로 변환한다.
import { fullDuration } from '../simulation/pipe/solver.js';

export function accept(state, event) {
  const { channel, jobId, kind } = event;
  const old = state[channel];
  if (old && jobId < old.jobId) return false;
  if (channel==='liquid' && old?.jobId===jobId && event.step<old.step) return false;
  if (channel === 'flow' && kind !== 'start') {
    if (!old || jobId !== old.jobId || old.cancelled || old.error) return false;
    const epoch=event.planEpoch??old.planEpoch??0;
    if(epoch<(old.planEpoch??0))return false;
    if(epoch>(old.planEpoch??0)){
      if(kind!=='selected')return false;
      Object.assign(old,{steps:0,loads:null,cp:null,preview:false,surfaceStudy:null,accuracy:null});
    }
    if (event.steps < old.steps) return false;
    Object.assign(old,event);
    if (kind === 'measuring') old.measuring = true;
    if (kind === 'selected') old.measuring = false;
    if (kind === 'cancel') old.cancelled = true;
    if (kind === 'flowSnapshot' && ['initializing','running'].includes(event.stage)) old.preview = true;
    return true;
  }
  if (channel === 'pipe' && old?.jobId === jobId) {
    if (event.field === old.field && event.revision < old.revision) return false;
    if (kind === 'pipeSnapshot' && event.field !== old.field) return false;
  }
  if (channel === 'check' && ['validationResult','validationProgress'].includes(kind)
      && (!old || old.jobId !== jobId || !['validate','validationProgress'].includes(old.kind))) return false;
  state[channel] = event;
  return true;
}

function path(diagram, active, completed, skipped, outcome, detail) {
  return { diagram, active, completed, skipped, outcome, detail };
}

function pipePath(p) {
  const full = p.settings.mode === 'full';
  const route = full ? 'PFull' : 'PLocal';
  const timing = full ? Math.min(100, 100*p.simulationTimeS/fullDuration).toFixed(0)+'%' : p.simulationTimeS?.toFixed(2)+' s';
  const done = p.done && full;
  const active = !p.lengthM ? ['PGrid'] : !p.source ? ['PSource'] : done ? ['PDone']
    : !p.running ? ['PPause'] : p.ready ? [route,'PView'] : ['PMode',route];
  const complete = !p.lengthM ? [] : !p.source ? ['PGrid'] : ['PGrid','PSource'];
  if (p.source && p.ready) complete.push('PMode');
  if (done) complete.push(route,'PView','PCheck');
  const outcome = p.error ? '계산 실패' : !p.lengthM ? '격자 준비' : !p.source ? '소스 지정 대기'
    : done ? '확산 완료' : !p.running ? '일시정지' : '확산 진행 중';
  return path('pipe',active,complete,p.source ? [full ? 'PLocal' : 'PFull'] : [],outcome,
    p.error || (p.source ? (full ? '전체 · ' : '국소 · 모의 시간 ') + timing + (p.delayed ? ' · 지연' : '') : '표면에 소스를 지정하세요.'));
}

export function projectProgress({ pipe, transport, flow:f, draft, liquid }) {
  if(transport){
    const {stage,status,detail}=transport;
    const steps=['PInlet','PSolve','PResult'];
    const i=stage==='done'?2:stage==='solve'?1:0;
    return [path('transport',[steps[i]],steps.slice(0,i),[],status,detail)];
  }
  if(liquid){
    const loop=['LStep','LSolve','LWall','LMeasure'];
    const active=liquid.error?['LError']:!liquid.backend?['LDevice']:liquid.playing?loop:['LPause'];
    return [path('liquid',active,liquid.backend?['LInput','LDevice']:['LInput'],[],
      liquid.error?'오류':!liquid.backend?'준비':liquid.playing?'스텝 계산 중':'일시정지',
      liquid.error||(!liquid.backend?'':liquid.backend+' · '+liquid.step+'스텝 · '+liquid.n+'입자'))];
  }
  if (pipe) return [pipePath(pipe)];
  if (!f) return [];
  const cpu = f.backend === 'cpu';
  const device = f.backend ? cpu ? 'DCpu' : 'DGpu' : f.measuring ? 'DMeasure' : f.recovery ? 'DRetry' : 'DRequest';
  const devicePath = path('device',[device], f.recovery && f.backend ? ['DRequest','DRetry'] : device === 'DRequest' ? [] : ['DRequest'],
    f.backend ? [cpu ? 'DGpu' : 'DCpu'] : [],f.backend ? cpu ? 'CPU' : 'WebGPU' : f.measuring ? '성능 측정 중' : '장치 확인',
    [f.maxD && (f.appliedGrid === 'local' ? '국소 ' : '균일 ')+f.maxD+'셀', f.fluxVariant === 'reference' && '기준 셰이더',
      f.applied?.population==='shifted' && '이동 분포',f.applied?.blockMode==='tiles' && '다중 블록',f.recovery || f.reason || f.error].filter(Boolean).join(' · '));
  let flow;
  if (draft?.dirty) {
    flow = path('flow',[draft.error ? 'FReject' : 'FCheck'],[],[],'적용 전',draft.error || '위에서 조건을 적용하세요.');
  } else if (f.error) {
    const reject = ['conditions','unsupported'].includes(f.code);
    flow = path('flow',[reject ? 'FReject' : 'FError'],[],[],reject ? '조건 거부' : '계산 실패',f.error);
  } else if (f.cancelled) {
    flow = path('flow',[],[],[],'일반 해석 대기','검증이 끝나면 계산을 다시 시작합니다.');
  } else if (!f.backend) {
    flow = path('flow',['FPlan'],['FInput','FCheck'],[],'장치와 격자 준비','적용할 조건을 확인하고 있습니다.');
  } else {
    const final = ['converged','limit'].includes(f.stage);
    const ramp = f.stage === 'initializing';
    const local = f.appliedGrid === 'local';
    const active = final ? [f.stage === 'limit' ? 'FLimit' : 'FDone','FView'] : [ramp ? 'FRamp' : 'FLoop'];
    const completed = ['FInput','FCheck','FPlan'];
    if (!ramp) completed.push('FRamp');
    if (f.preview) completed.push('FPreview');
    if (final) completed.push('FLoop','FInspect','FStop');
    if (local && !ramp) (final ? completed : active).push('FSync');
    const wall=f.surfaceStudy?.mode==='wall'?f.surfaceStudy:null;
    const verdict={pass:'통과',fail:'미달',incomparable:'비교 불가'};
    const detail = [f.surfaceStudy && (f.surfaceStudy.mode==='wall'?'벽면':'공통 거리')+' 유효 '+f.surfaceStudy.valid+'/'+f.surfaceStudy.count,
      wall&&verdict[wall.status]&&'벽면 '+verdict[wall.status],
      Number.isFinite(wall?.mae)&&'MAE '+wall.mae.toFixed(5),wall?.reason,f.rejection,
      f.steps+' / '+f.maxSteps+'회',Number.isFinite(f.residual) && '잔차 '+f.residual.toExponential(2),
      f.appliedConditions && 'Re '+ +f.appliedConditions.reD.toPrecision(5)].filter(Boolean).join(' · ');
    flow = path('flow',active,completed,local ? [] : ['FSync'],
      f.rejection?'후속 격자 비교 불가':final ? f.stage === 'limit' ? '한도 도달 · 미수렴' : '수렴 완료' : ramp ? '초기 가속' : '반복 계산 중',detail);
  }
  return [flow,devicePath];
}
