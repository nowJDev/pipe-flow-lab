// 단면과 익형으로 외피를 생성하고 같은 좌표식으로 해석 격자의 고체를 판정한다.
import { BufferGeometry, Float32BufferAttribute, CylinderGeometry } from 'three';

export const sides = [-1, 1];
export const tau = 2 * Math.PI;
const power = (v, p) => Math.sign(v) * Math.abs(v) ** p;
const mix = (a, b, t) => a + (b-a)*t;

export function patch(rows, cols, point, flip = false) {
  const xyz = [], indices = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      xyz.push(...point(i/rows, j/cols));
      if (!i || !j) continue;
      const d = i*(cols+1)+j, a = d-cols-2, b = d-1, c = a+1;
      if (flip) indices.push(a,c,b,b,c,d);
      else indices.push(a,b,c,b,d,c);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(xyz, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// 각 단면은 길이 위치, 바닥, 천장, 반폭 순이다. 면의 두 축에 독립적인 곡률을 준다.
function shell(stations, exponent, segments, offset = 0, arch = false) {
  const left = stations[0][0], right = stations.at(-1)[0];
  function section(x) {
    let k = 1;
    while (k < stations.length-1 && stations[k][0] < x) k++;
    const a = stations[k-1], b = stations[k];
    const t = Math.max(0, Math.min(1, (x-a[0])/(b[0]-a[0])));
    return [mix(a[1],b[1],t), mix(a[2],b[2],t), mix(a[3],b[3],t)];
  }
  function bounds(x, z, lo, hi) {
    if (arch) {
      const dx = Math.abs(x)-0.312;
      const fender = Math.exp(-((dx/0.112)**2));
      hi += 0.019*fender*Math.abs(z)**3;
      const archHeight = Math.sqrt(Math.max(0, 0.092**2 - dx*dx));
      if (Math.abs(dx) < 0.092) {
        const cut = -0.085 + archHeight;
        lo = mix(lo, cut, Math.min(1, Math.max(0, (Math.abs(z)-0.58)*8)));
      }
    }
    return [lo, hi];
  }
  function point(x, angle, lift = 0) {
    const [bottom, top, w] = section(x);
    const z = power(Math.sin(angle), exponent);
    const [a,b] = bounds(x,z,bottom,top);
    const y = power(Math.cos(angle), exponent);
    return [x, (a+b)/2 + y*((b-a)/2 + lift), offset + z*(w+lift)];
  }
  return {
    point, section,
    contains(x,y,z, margin = 0) {
      if (x < left || x > right) return false;
      const [bottom,top,w] = section(x);
      if (Math.abs(z-offset) > w+margin) return false;
      const c = (z-offset)/(w+margin);
      const [a,b] = bounds(x,c,bottom,top);
      return Math.abs((2*y-a-b)/(b-a+2*margin))**(2/exponent) + Math.abs(c)**(2/exponent) <= 1;
    },
    geometry: () => patch(segments, 64, (u,v) => point(mix(left,right,u), (v-0.5)*tau), true),
  };
}

export const body = shell([
  [-0.5,-0.065,-0.064,0.001],[-0.498,-0.096,-0.029,0.118],[-0.487,-0.117,-0.008,0.174],
  [-0.461,-0.121,0.005,0.202],[-0.42,-0.122,0.016,0.219],[-0.35,-0.122,0.03,0.229],
  [-0.29,-0.122,0.038,0.23],[-0.225,-0.122,0.042,0.223],[-0.15,-0.122,0.044,0.216],
  [-0.04,-0.122,0.04,0.211],[0.1,-0.122,0.041,0.215],[0.19,-0.122,0.05,0.225],
  [0.275,-0.122,0.06,0.234],[0.34,-0.122,0.063,0.235],[0.42,-0.12,0.057,0.226],
  [0.478,-0.11,0.05,0.21],[0.494,-0.099,0.04,0.185],[0.5,-0.03,-0.029,0.001],
], 0.5, 220, 0, true);

export const cabin = shell([
  [-0.235,0.024,0.025,0.001],[-0.214,0.018,0.044,0.153],[-0.18,0.016,0.064,0.179],
  [-0.117,0.014,0.108,0.179],[-0.055,0.014,0.144,0.177],[-0.016,0.014,0.158,0.175],
  [0.044,0.014,0.164,0.174],[0.113,0.014,0.16,0.175],[0.179,0.014,0.145,0.18],
  [0.242,0.019,0.119,0.181],[0.33,0.032,0.079,0.17],[0.386,0.04,0.048,0.135],
  [0.39,0.043,0.044,0.001],
], 0.74, 106);

function tire(x,z) {
  return {
    contains: (a,b,c) => Math.hypot(a-x,b+0.085) <= 0.084 && Math.abs(c-z) <= 0.041,
    geometry() {
      const geo = new CylinderGeometry(0.084,0.084,0.082,64,8).rotateX(Math.PI/2).translate(x,-0.085,z);
      geo.deleteAttribute('uv');
      return geo;
    },
  };
}
export const car = [body, cabin, ...sides.flatMap(i => sides.map(j => tire(i*0.312,j*0.187)))];

export const fuselage = shell([
  [-0.5,-0.013,-0.012,0.001],[-0.496,-0.026,0.001,0.014],[-0.485,-0.038,0.012,0.026],
  [-0.466,-0.049,0.024,0.04],[-0.448,-0.054,0.042,0.049],[-0.425,-0.058,0.056,0.055],
  [-0.397,-0.06,0.06,0.058],[-0.34,-0.061,0.061,0.059],[0.235,-0.061,0.061,0.059],
  [0.285,-0.056,0.06,0.056],[0.34,-0.039,0.057,0.048],[0.413,-0.006,0.052,0.032],
  [0.47,0.017,0.045,0.015],[0.496,0.027,0.039,0.006],[0.5,0.033,0.034,0.001],
], 1, 152);

function foil(side, tail = false) {
  const vertical = !side;
  const span = vertical ? 0.174 : tail ? 0.19 : 0.481;
  function shape(t) {
    if (vertical) return [0.292+0.134*t, 0.163-0.108*t, 0, 0.014-0.009*t];
    if (tail) return [0.322+0.114*t, 0.138-0.092*t, 0.019+0.037*t, 0.012-0.008*t];
    return [-0.163+0.332*t, 0.29-0.145*t-0.093*Math.min(t*2.75,1),
      -0.026+0.049*t+0.053*t**18, 0.024-0.02*t];
  }
  function point(t,u,face = 1,lift = 0) {
    const [x, chord, center, r] = shape(t);
    const h = center + r*0.65*u*(1-u) + face*(r*Math.sqrt(4*u*(1-u))*(1.28-0.72*u)+lift);
    return vertical ? [x+chord*u,0.03+t*span,h] : [x+chord*u,h,side*span*t];
  }
  return {
    point,
    contains(x,y,z,margin = 0) {
      const t = (vertical ? y-0.03 : side*z) / span;
      if (t < 0 || t > 1) return false;
      const [start, chord, center, r] = shape(t);
      const u = (x-start)/chord;
      if (u < 0 || u > 1) return false;
      return Math.abs((vertical ? z : y) - center - r*0.65*u*(1-u))
        <= r*Math.sqrt(4*u*(1-u))*(1.28-0.72*u) + margin;
    },
    geometry: () => patch(48, 48, (v,t) => point(t,(1-Math.cos(tau*v))/2,v < 0.5 ? 1 : -1), side === 1),
  };
}

export const engines = sides.map(side => shell([
  [-0.202,-0.098,-0.097,0.001],[-0.201,-0.14,-0.054,0.043],[-0.196,-0.145,-0.049,0.048],
  [-0.183,-0.147,-0.047,0.05],[-0.132,-0.146,-0.048,0.049],[-0.088,-0.14,-0.054,0.043],
  [-0.072,-0.135,-0.059,0.038],[-0.069,-0.098,-0.097,0.001],
], 1, 40, side*0.16));
export const wings = sides.map(side => foil(side));
export const stabilizers = sides.map(side => foil(side,true));
export const fin = foil(0);
export const plane = [fuselage, ...wings, ...stabilizers, fin, ...engines];
