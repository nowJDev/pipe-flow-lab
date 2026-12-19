// CPU 기준 격자와 WebGPU 후보의 실행 한도 및 측정 결과를 비교한다.
export const version = 4;
export function dispatchArgs(limits,n,workgroupSize=128) {
  const groups=Math.ceil(n/workgroupSize);
  if(!Number.isSafeInteger(n)||n<1||![64,128,256].includes(workgroupSize)
    ||workgroupSize>Math.min(limits.maxComputeInvocationsPerWorkgroup,limits.maxComputeWorkgroupSizeX)
    ||groups>limits.maxComputeWorkgroupsPerDimension) throw RangeError('GPU 작업 그룹 한도 초과');
  return new Uint32Array([groups,1,1]);
}
export const levels = { basic: 8, medium: 12, high: 16, veryHigh: 24 };
export const settings = quality => {
  const D = levels[quality];
  return { D, period: 4*D, ramp: 80*D, maxSteps: 225*D };
};

export function estimateBuffers({size:n, linkBytes, paramsBytes, masked, loadLinks=0, accumulation, loadStride=9}) {
  const totals=32*Math.ceil(loadLinks/128);
  const sizes = { input:76*n, output:76*n, links:linkBytes, field:16*n, previous:16*n, mask:masked?4*n:0,
    partial:16*Math.ceil(n/128), stats:16, fault:4, wall:loadStride*4*loadLinks,totals:accumulation==='kahan'?2*totals:totals,staging:16*n+20+totals, params:paramsBytes };
  return {sizes, total:Object.values(sizes).reduce((sum,v)=>sum+v,0), inspect:20+totals,
    hostArrays:loadStride*4*loadLinks+92*n+linkBytes+paramsBytes};
}

export function allows(limits, D, layout) {
  const n = layout?.size ?? 96 * D ** 3;
  const sizes = layout ? estimateBuffers(layout).sizes : {input:76*n};
  return Object.entries(sizes).every(([name,bytes])=>bytes<=limits.maxBufferSize
      && (name==='staging'||name==='params'||bytes<=limits.maxStorageBufferBindingSize))
    && limits.maxStorageBuffersPerShaderStage >= 5
    && limits.maxComputeInvocationsPerWorkgroup >= 128 && limits.maxComputeWorkgroupSizeX >= 128
    && Math.ceil(Math.max(n,layout?.loadLinks??0) / 128) <= limits.maxComputeWorkgroupsPerDimension;
}

export function validProfile(p, limits, now = Date.now()) {
  return p?.version === version && p.limits === limits && Number.isFinite(p.time)
    && now >= p.time && now - p.time < 7 * 86400000
    && p.times?.basic > 0 && Object.entries(p.times).every(([key, cost]) =>
      (key === 'cpu' || Object.hasOwn(levels, key)) && Number.isFinite(cost) && cost > 0);
}

export function choose(backend, quality, times) {
  if (backend === 'cpu') return 'cpu';
  if (quality !== 'auto' && (backend === 'webgpu' || quality !== 'basic')) return quality;
  if (!times.basic || (backend === 'auto' && !(times.basic <= 0.8 * times.cpu))) return 'cpu';
  if (quality === 'basic') return 'basic';
  return ['basic','medium','high'].findLast(key => times[key] <= 3000) ?? 'basic';
}
