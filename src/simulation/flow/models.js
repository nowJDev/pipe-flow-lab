// 렌더 메시와 고체 판정에 동일한 정규화 형상과 부품 좌표를 사용한다.
import { BoxGeometry, CylinderGeometry, RingGeometry, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function box(x, y, z, w, h, d, sweep = 0) {
  return {
    contains: (a, b, c) => Math.abs(a - x - sweep * Math.abs(c - z)) <= w / 2
      && Math.abs(b - y) <= h / 2 && Math.abs(c - z) <= d / 2,
    geometry() {
      const geo = new BoxGeometry(w, h, d, 10, 6, 16);
      const p = geo.attributes.position;
      if (sweep) {
        for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + sweep * Math.abs(p.getZ(i)));
        geo.computeVertexNormals();
      }
      return geo.translate(x, y, z);
    },
  };
}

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

function wheel(x, z) {
  return {
    contains: (a, b, c) => Math.hypot(a - x, b + 0.13) <= 0.115 && Math.abs(c - z) <= 0.07,
    geometry: () => new CylinderGeometry(0.115, 0.115, 0.14, 32, 6).rotateX(Math.PI / 2).translate(x, -0.13, z),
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
  cube: [box(0, 0, 0, 1, 1, 1)],
  cylinder: [upright(0.5)],
  pipe: [pipe],
  cone: [upright(0)],
  car: [
    box(0, -0.032, 0, 1, 0.19, 0.46),
    oval(0.055, 0.052, 0, 0.68, 0.386, 0.43),
    wheel(-0.31, 0.205), wheel(-0.31, -0.205), wheel(0.31, 0.205), wheel(0.31, -0.205),
  ],
  plane: [
    oval(0, 0, 0, 1, 0.21, 0.19), oval(-0.24, 0.07, 0, 0.27, 0.16, 0.15),
    box(-0.115, 0, 0, 0.22, 0.13, 1, 0.33), box(0.35, 0.025, 0, 0.14, 0.09, 0.44, 0.3),
    box(0.39, 0.125, 0, 0.135, 0.26, 0.13),
  ],
};

export function modelGeometry(key) {
  return mergeGeometries(models[key].map(part => part.geometry()));
}
