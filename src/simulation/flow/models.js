// 렌더 메시와 고체 판정에 동일한 정규화 형상과 부품 좌표를 사용한다.
import { CatmullRomCurve3, TubeGeometry, Vector3, BoxGeometry, CylinderGeometry, RingGeometry, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { car, plane, wings, sides } from './vehicles.js';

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

export const choices = {
  car: { mirror: '사이드미러', spoiler: '스포일러' },
  plane: { pylon: '엔진 지지대', fairing: '플랩 덮개' },
};

// 재질 병합 전의 모델 좌표로 렌더러와 해석기가 같은 형상을 생성한다.
export function accessories(key, enabled = Object.keys(choices[key] ?? {})) {
  const parts = [];
  function add(group, color, geometry, position, angle = 0) {
    if (!enabled.includes(group)) return;
    if (position) geometry.rotateZ(angle).translate(...position);
    geometry.deleteAttribute('uv');
    parts.push({ group, id: group + parts.filter(p => p.group === group).length, color, geometry, kind: 'solid' });
  }
  const oval = (...size) => new SphereGeometry(1,20,10).scale(...size);
  if (key === 'car') {
    for (const s of sides) {
      const path = [[-0.133,0.052,s*0.175],[-0.12,0.069,s*0.214],[-0.124,0.074,s*0.242]];
      add('mirror','seal',new TubeGeometry(new CatmullRomCurve3(path.map(p=>new Vector3(...p))),10,0.005,6));
      add('mirror','trim',oval(0.023,0.013,0.033),[-0.125,0.078,s*0.245]);
      add('spoiler','trim',new BoxGeometry(0.02,0.042,0.007),[0.435,0.074,s*0.131],-0.41);
      add('spoiler','seal',new BoxGeometry(0.07,0.027,0.005),[0.448,0.094,s*0.208]);
    }
    add('spoiler','trim',new BoxGeometry(0.058,0.008,0.42),[0.448,0.093,0],0.08);
  }
  if (key === 'plane') sides.forEach((s,i) => {
    add('pylon','steel',oval(0.087,0.015,0.009),[-0.075,-0.043,s*0.16],0.28);
    for (const t of [0.25,0.41,0.59,0.72])
      add('fairing','steel',oval(0.045,0.006,0.005),wings[i].point(t,0.88,-1,0.003));
  });
  return parts;
}

export function buildParts(key, enabled) {
  return models[key].map((part,i) => ({
    id: key+i, group: key, kind:'solid', geometry:part.geometry(), cap: true,
  })).concat(accessories(key,enabled).map(p => ({ ...p, cap:p.geometry.type==='TubeGeometry' })));
}

export const geometryKey = (key, enabled) => [key,...(enabled ? ['detail',...enabled.slice().sort()] : [])].join('/');

export function modelGeometry(key, enabled) {
  const parts = models[key];
  const pieces = buildParts(key, enabled ?? []);
  const meshes = pieces.map(p => p.geometry);
  const geometry = mergeGeometries(meshes);
  let first = 0, end = 0;
  geometry.userData.ranges = pieces.map(({id,geometry:geo}) => {
    const count = geo.index.count / 3;
    first += count;
    const start=end;
    end+=geo.attributes.position.count;
    return { id, first:first-count, count, start, end };
  });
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
