// API 노출과 공유 메모리 요건을 확인하고 실제 장치 사용 여부는 계산기에 맡긴다.
export function support(env){
  const reason=!env.crossOriginIsolated?'페이지 격리 없음 · 공유 메모리 미지원':
    typeof env.SharedArrayBuffer!=='function'?'공유 메모리 미지원':
    typeof env.WebAssembly?.Memory!=='function'?'WebAssembly 메모리 미지원':
    typeof env.Worker!=='function'?'하위 Worker 미지원':
    typeof env.Atomics?.wait!=='function'?'Atomics 동기화 미지원':'';
  return {ok:!reason,reason};
}
export function capabilities(env){
  return {shared:support(env).ok,gpu:env.isSecureContext===true&&typeof env.navigator?.gpu?.requestAdapter==='function'};
}
