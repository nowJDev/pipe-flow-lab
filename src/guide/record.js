// 비교할 물리 조건을 정렬하고 현재 실행과 기록의 출처·측정값을 보존한다.
const session=globalThis.crypto?.randomUUID?.()??String(performance.timeOrigin);
export const buildRevision=typeof __BUILD_REVISION__==='string'?__BUILD_REVISION__:null;
function normalized(value){
  if(Array.isArray(value))return value.map(normalized);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort()
    .map(key=>[key,normalized(value[key])]));
  return typeof value==='number'&&!Number.isFinite(value)||value===undefined?null:value;
}
export function evidenceRecord(s,axes){
  const revision=s.planEpoch??s.revision??s.epoch??0;
  const conditions=normalized(s.conditions??{});
  const origin=s.origin??'current';
  const codeVersion=s.codeVersion??buildRevision;
  const applied=s.applied??s.diagnostics?.applied;
  const requestedDevice=s.requested?.device??s.requested?.requestedBackend??s.requested?.backend??null;
  const appliedDevice=s.backend??applied?.backend??conditions.device??null;
  return {version:1,schemaVersion:3,ruleVersion:2,source:origin,origin,channel:s.channel,
    testId:s.testId??s.caseId??s.channel,codeVersion,
    sessionId:session,geometryVersion:normalized(s.geometryKey??conditions.geometryKey??conditions.types??conditions.preset??null),
    deviceId:s.deviceId??s.diagnostics?.deviceId??null,
    seed:s.seed??s.requested?.seed??null,repeat:s.repeat??null,requestedDevice,appliedDevice,
    policy:normalized(s.policy??applied?.study??applied?.gridPolicy??conditions.mode??null),
    simulationTimeS:s.simulationTimeS??s.time??null,appliedAtMs:s.appliedAtMs??null,
    approvedAtMs:s.approvedAtMs??null,rawSource:s.rawSource??'#axes',
    runId:s.runId??[session,s.channel,s.jobId,revision].join('/'),jobId:s.jobId,revision,
    generation:s.generation??s.epoch??null,lineRevision:s.lineRevision??null,
    recordedAt:s.recordedAt??new Date().toISOString(),step:s.steps??s.step??null,
    deviceTrial:s.deviceTrial,requested:normalized(s.requested??{}),conditions,conditionKey:s.conditionKey??JSON.stringify(conditions),
    axes:axes.map(a=>({...a,denominator:a.denominator??a.sampleCount??null,
      ...(a.value!=null&&!Number.isFinite(a.value)?{value:null,status:'unknown',reason:'비유한 값'}:{})}))};
}
function incomplete(v){
  return v==null||typeof v==='object'&&Object.values(v).some(incomplete);
}
export function comparison(a,b,axis){
  if(!a||!b||a.channel!==b.channel||a.origin!==b.origin||a.ruleVersion!==b.ruleVersion||
    a.schemaVersion!==b.schemaVersion||!a.conditions||!b.conditions)return false;
  if(a.schemaVersion===3){
    if(a.testId!==b.testId||a.codeVersion!==b.codeVersion||a.seed!==b.seed||
      JSON.stringify(a.geometryVersion)!==JSON.stringify(b.geometryVersion)||
      axis!=='device'&&(a.appliedDevice!==b.appliedDevice||a.deviceId!==b.deviceId||
        !a.deviceId&&a.sessionId!==b.sessionId)||
      axis!=='policy'&&JSON.stringify(a.policy)!==JSON.stringify(b.policy))return false;
    if((!a.codeVersion||a.codeVersion.endsWith('-dirty'))&&(!a.sessionId||a.sessionId!==b.sessionId))return false;
  }
  if(axis&&(!Object.hasOwn(a.conditions,axis)||!Object.hasOwn(b.conditions,axis)))return false;
  const fixed=x=>normalized(Object.fromEntries(Object.entries(x.conditions).filter(([k])=>k!==axis)));
  const left=fixed(a),right=fixed(b);
  return Object.keys(left).length>0&&!incomplete(a.conditions)&&!incomplete(b.conditions)&&
    JSON.stringify(left)===JSON.stringify(right);
}
