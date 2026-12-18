// 가상 배관 계측값과 설비 주변 시각화용 유선을 정의한다.
export const metrics = {
  temperature: { label: '온도', unit: '°C', range: [20, 80], ticks: [20, 40, 60, 80], digits: 0 },
  pressure: { label: '압력', unit: 'bar', range: [0, 5], ticks: [0, 1, 2, 3, 4, 5], digits: 1 },
};

export const segments = [
  { id: 'P-01', label: '유입부', start: 0, temperature: 26, pressure: 4.6 },
  { id: 'P-02', label: '상승 구간', start: 0.26, temperature: 44, pressure: 4.1 },
  { id: 'P-03', label: '가열 구간', start: 0.47, temperature: 78, pressure: 3.4 },
  { id: 'P-04', label: '하강 구간', start: 0.68, temperature: 66, pressure: 2.8 },
  { id: 'P-05', label: '배출부', start: 0.84, temperature: 57, pressure: 2.1 },
];

export function segmentAt(progress) {
  return segments.findLast(({ start }) => progress >= start) ?? segments[0];
}

export function segmentMidpoint(segment) {
  const index = segments.indexOf(segment);
  return (segment.start + (segments[index + 1]?.start ?? 1)) / 2;
}

export function reading(segment, key) {
  const { digits, unit } = metrics[key];
  return segment[key].toFixed(digits) + ' ' + unit;
}

export const bodyRadius = 1.75;
export const pressureRange = [0, 50];
export const palette = [
  [0, '#303d91'], [0.22, '#309bcc'], [0.44, '#26c6ac'],
  [0.62, '#e2d555'], [0.82, '#f39446'], [1, '#f14b3b'],
];

export function surfacePressure(x) {
  const upstream = Math.max(0, Math.min(1, -x / bodyRadius));
  const downstream = Math.max(0, Math.min(1, x / bodyRadius));
  return 9 * (1 - downstream) + 41 * upstream ** 1.6;
}

export function makeStreamline(y, z) {
  const radius = Math.hypot(y, z);
  const angle = Math.atan2(z, y);
  const clearance = Math.max(0, bodyRadius + 0.55 - radius);

  return Array.from({ length: 129 }, (_, index) => {
    const x = (index - 64) / 8;
    const offset = clearance * Math.exp(-(x ** 2) / 7);
    const spread = 0.25 * Math.exp(-(x ** 2) / 24 - radius / 3);
    const distance = radius + offset + spread;
    return [x, Math.cos(angle) * distance, Math.sin(angle) * distance];
  });
}
