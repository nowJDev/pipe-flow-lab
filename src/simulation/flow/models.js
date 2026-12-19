// 렌더 메시와 고체 판정에 동일한 정규화 형상과 부품 좌표를 사용한다.
import { BoxGeometry, CylinderGeometry, RingGeometry, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { car, plane } from './vehicles.js';

function oval(x, y, z, w, h, d) {
  return {
    contains: (a, b, c) => ((a - x) / w) ** 2 + ((b - y) / h) ** 2 + ((c - z) / d) ** 2 <= 0.25,
    geometry: () => new SphereGeometry(0.5, 48, 32).scale(w, h, d).translate(x, y, z),
  };
}

function upright(top) {
  return {
    contains: (x, y, z) => Math.abs(y) <= 0.5 && Math.hypot(x, z) <= 0.5 + (top - 0.5) * (y + 0.5),
    geometry: () => new CylinderGeometry(top, 0.5, 1, 64, 24),
  };
}

const outer = 0.46;
const inner = 0.19;
const pipe = {
  contains(x, y, z) {
    const r = Math.hypot(y, z);
    return Math.abs(x) <= 0.5 && r <= outer && r >= inner;
  },
  geometry() {
    const wall = r => new CylinderGeometry(r, r, 1, 64, 24, true).rotateZ(Math.PI / 2);
    const inside = wall(inner);
    const idx = inside.index.array;
    for (let k = 0; k < idx.length; k += 3) [idx[k], idx[k + 1]] = [idx[k + 1], idx[k]];
    inside.computeVertexNormals();
    const rim = sign => new RingGeometry(inner, outer, 64, 8).rotateY(sign * Math.PI / 2).translate(sign / 2, 0, 0);
    return mergeGeometries([wall(outer), inside, rim(-1), rim(1)]);
  },
};

export const models = {
  sphere: [oval(0, 0, 0, 1, 1, 1)],
  cube: [{
    contains: (x, y, z) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 0.5,
    geometry: () => new BoxGeometry(1, 1, 1, 10, 6, 16),
  }],
  cylinder: [upright(0.5)],
  pipe: [pipe],
  cone: [upright(0)],
  car, plane,
};

export function modelGeometry(key) {
  const parts = models[key];
  const meshes = parts.map(part => part.geometry());
  const geometry = mergeGeometries(meshes);
  if (parts.length === 1) return geometry;
  const exposed = new Uint8Array(geometry.attributes.position.count);
  let k = 0;
  meshes.forEach(({ attributes: { position: p, normal: n } }, partIndex) => {
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + n.getX(i)*0.0001;
      const y = p.getY(i) + n.getY(i)*0.0001;
      const z = p.getZ(i) + n.getZ(i)*0.0001;
      exposed[k++] = !parts.some((other, j) => partIndex !== j && other.contains(x,y,z));
    }
  });
  geometry.userData.exposed = exposed;
  return geometry;
}
