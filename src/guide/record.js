// 비교할 물리 조건을 정렬하고 현재 실행과 기록의 출처·측정값을 보존한다.
const session=globalThis.crypto?.randomUUID?.()??String(performance.timeOrigin);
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
  return {version:1,schemaVersion:2,ruleVersion:1,source:origin,origin,channel:s.channel,
    runId:s.runId??[session,s.channel,s.jobId,revision].join('/'),jobId:s.jobId,revision,
    generation:s.generation??s.epoch??null,lineRevision:s.lineRevision??null,
    recordedAt:s.recordedAt??new Date().toISOString(),step:s.steps??s.step??null,
    deviceTrial:s.deviceTrial,requested:normalized(s.requested??{}),conditions,conditionKey:s.conditionKey??JSON.stringify(conditions),
    axes:axes.map(a=>a.value!=null&&!Number.isFinite(a.value)?
      {...a,value:null,status:'unknown',reason:'비유한 값'}:a)};
}
function incomplete(v){
  return v==null||typeof v==='object'&&Object.values(v).some(incomplete);
}
export function comparison(a,b,axis){
  if(!a||!b||a.channel!==b.channel||a.origin!==b.origin||a.ruleVersion!==b.ruleVersion||
    a.schemaVersion!==b.schemaVersion||!a.conditions||!b.conditions)return false;
  if(axis&&(!Object.hasOwn(a.conditions,axis)||!Object.hasOwn(b.conditions,axis)))return false;
  const fixed=x=>normalized(Object.fromEntries(Object.entries(x.conditions).filter(([k])=>k!==axis)));
  const left=fixed(a),right=fixed(b);
  return Object.keys(left).length>0&&!incomplete(a.conditions)&&!incomplete(b.conditions)&&
    JSON.stringify(left)===JSON.stringify(right);
}
