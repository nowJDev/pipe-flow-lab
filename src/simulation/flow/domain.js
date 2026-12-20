// 북쪽 기준 유입 방위를 바람 좌표계로 변환하고 셀 중심을 복셀화한다.
import { models } from './models.js';

export const normalize = degrees => Math.round((degrees % 360 + 360) % 360) % 360;

export function wind(degrees) {
  const theta = normalize(degrees) * Math.PI / 180;
  const dx = -Math.sin(theta);
  const dz = Math.cos(theta);
  return {
    world: (x, y, z) => [dx * x - dz * z, y, dz * x + dx * z],
    local: (x, y, z) => [dx * x + dz * z, y, -dz * x + dx * z],
  };
}

export function domain(key, degrees, D = 8, patch) {
  const basis = wind(degrees);
  const [nx,ny,nz] = patch?.dims ?? [6*D,4*D,4*D];
  const offset = patch?.offset ?? [0,0,0];
  const index = (x, y, z) => x + nx * (y + ny * z);
  const size = nx * ny * nz;
  const solid = new Uint8Array(size);
  const shiftD=patch?.shiftD??0;
  if(!Number.isFinite(shiftD))throw RangeError('격자 원점 이동 오류');
  const center = 2 * D - 0.5 - shiftD*D;
  const world = (x, y, z) => basis.world((x + offset[0] - center) / D, (y + offset[1] - center) / D, (z + offset[2] - center) / D);
  const local = (x, y, z) => basis.local(x, y, z).map((v,i) => v * D + center - offset[i]);
  const inside = (x, y, z) => x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz;
  const fluid = p => {
    const cell = p.map(Math.round);
    return inside(...cell) && !solid[index(...cell)];
  };
  const parts = models[key] ?? [];
  // 날개와 동체가 두 셀 사이로 사라지는 것을 줄이기 위해 두께 방향에만 여유를 준다.
  const margin = key === 'plane' ? 0.42 / D : 0;
  const counts = parts.map(() => 0);
  if (parts.length) for (let z = D; z < 3 * D; z++) {
    for (let y = D; y < 3 * D; y++) {
      for (let x = D; x < 3 * D; x++) {
        const p = world(x, y, z);
        parts.forEach((part, i) => {
          if (part.contains(...p, margin)) {
            solid[index(x, y, z)] = 1;
            counts[i]++;
          }
        });
      }
    }
  }
  if (key === 'pipe') {
    for (let i = -D; i <= D; i++) {
      if (!fluid(local(i / D, 0, 0))) throw Error('파이프 통로의 격자 해상도가 부족합니다.');
    }
  }
  return { D, offset, shiftD, angle:degrees, nx, ny, nz, size, solid, thin: counts.includes(0) || margin > 0, basis, index, inside, fluid, world, local };
}

// 채널은 셀 중심에서 벽까지 반 셀이며 유입 단면의 연속 평균값을 1로 둔다.
export function inlet(y,ny) {
  const t=(y+.5)/ny;
  return 6*t*(1-t);
}
