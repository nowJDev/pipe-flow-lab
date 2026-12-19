// CPU 기준 격자와 WebGPU 후보의 실행 한도 및 측정 결과를 비교한다.
export const version = 1;
export const levels = { basic: 8, medium: 12, high: 16 };
export const settings = quality => {
  const D = levels[quality];
  return { D, period: 4*D, ramp: 80*D, maxSteps: 225*D };
};

export function allows(limits, D) {
  const n = 96 * D ** 3;
  return 76*n <= Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize)
    && limits.maxStorageBuffersPerShaderStage >= 5
    && limits.maxComputeInvocationsPerWorkgroup >= 128 && limits.maxComputeWorkgroupSizeX >= 128
    && Math.ceil(n / 128) <= limits.maxComputeWorkgroupsPerDimension;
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
  return Object.keys(levels).findLast(key => times[key] <= 3000) ?? 'basic';
}
