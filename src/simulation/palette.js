// 배관과 설비의 고정 범례에 사용하는 공통 색상표를 정의한다.
import { Color } from 'three';

export const palette = ['#345ac3', '#25a5df', '#29cdb3', '#ecdc54', '#ff913c', '#f23930'];
const stops = palette.map(hex => new Color(hex));

export function heatColor(value, target) {
  const x = Math.min(1, Math.max(0, value)) * (stops.length - 1);
  const low = Math.min(stops.length - 2, Math.floor(x));
  return target.copy(stops[low]).lerp(stops[low + 1], x - low);
}
