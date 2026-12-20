// 유체 셀의 밀도와 속도를 보간해 표면 압력계수와 중점법 유선을 추출한다.
import { levelsAt } from './blocks.js';
import { U } from './lbm.js';

export function interpolate(grid, data, point, channels, stencil) {
  const [x, y, z] = point;
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z);
  const result = Array(channels).fill(0);
  const tree = grid.boundary?.tree;
  const start = tree && grid.world(...point);
  let total = 0;
  for (let i = a; i <= a + 1; i++) {
    for (let j = b; j <= b + 1; j++) {
      for (let k = c; k <= c + 1; k++) {
        if (!grid.inside(i, j, k)) continue;
        const index = grid.index(i, j, k);
        if (grid.solid[index] || (grid.active && !grid.active[index])) continue;
        if (tree?.blocked(start, grid.world(i,j,k))) continue;
        const w = (1 - Math.abs(i - x)) * (1 - Math.abs(j - y)) * (1 - Math.abs(k - z));
        total += w;
        if (stencil) stencil.push(index,w);
        for (let d = 0; d < channels; d++) result[d] += w * data[index * channels + d];
      }
    }
  }
  if (stencil && total>=0.5) for(let j=1;j<stencil.length;j+=2) stencil[j]/=total;
  return total >= 0.5 ? result.map(v => v / total) : null;
}

export function surface(sim, geometry, pool = {}) {
  // 최내부 직육면체는 모든 표면과 2.5셀까지의 보간 이웃을 포함한다.
  const {grid,rho}=sim.levels?.at(-1) ?? sim;
  const { position, normal } = geometry.attributes;
  const Cp = pool.Cp ?? new Float32Array(position.count);
  const surfaceValid = pool.surfaceValid ?? new Uint8Array(position.count);
  surfaceValid.fill(0);
  Cp.fill(0);
  const { exposed } = geometry.userData;
  const cache = grid.boundary && (grid.stencils ??= new WeakMap());
  if (cache && !cache.has(geometry)) cache.set(geometry,[]);
  const stencils = cache?.get(geometry);
  const missing = grid.boundary && new Uint8Array(position.count);
  if (missing) for (const {id,start,end} of geometry.userData.ranges) {
    if (!grid.boundary.hitsById[id]) missing.fill(1,start,end);
  }
  let valid = 0, saturated = 0, buried = 0;
  for (let i = 0; i < position.count; i++) {
    if (exposed && !exposed[i]) { buried++; continue; }
    if (missing?.[i]) continue;
    const saved = stencils?.[i];
    if (saved) {
      if (!saved.length) continue;
      let delta = 0;
      for (let j=0;j<saved.length;j+=2) delta += saved[j+1]*(rho[saved[j]]-1);
      Cp[i] = 2 * delta / (3 * U ** 2);
      if (Math.abs(Cp[i]) > 2) saturated++;
      valid++;
      surfaceValid[i] = 1;
      continue;
    }
    if (stencils) stencils[i]=[];
    const p = grid.local(position.getX(i), position.getY(i), position.getZ(i));
    const n = grid.basis.local(normal.getX(i), normal.getY(i), normal.getZ(i));
    for (const distance of [0.75, 1.25, 2, 2.5]) {
      const point = p.map((x,d) => x+distance*n[d]);
      if (grid.boundary?.tree.blocked(grid.world(...p),grid.world(...point))) continue;
      const stencil = stencils && [];
      const density = interpolate(grid, rho, point, 1, stencil);
      if (!density) continue;
      if (stencils) stencils[i]=stencil;
      Cp[i] = 2 * (density[0] - 1) / (3 * U ** 2);
      if (Math.abs(Cp[i]) > 2) saturated++;
      valid++;
      surfaceValid[i] = 1;
      break;
    }
  }
  const total = position.count;
  if (total === buried) throw Error('노출된 표면이 없습니다.');
  return { Cp, surfaceValid, diagnostics: { total, buried, exposed: total-buried, valid,
    coverage: valid / (total-buried), saturated, thin: grid.thin } };
}

// 한 스텝이 0.5셀 이내이므로 각 축에서 격자면을 최대 한 번만 지난다.
function clearSegment(grid, p, q) {
  if (!grid.fluid(q) || grid.boundary?.tree.blocked(grid.world(...p),grid.world(...q))) return false;
  const times = [0, 1];
  for (let i = 0; i < 3; i++) {
    const a = Math.round(p[i]), b = Math.round(q[i]);
    if (a !== b) times.push(((a + b) / 2 - p[i]) / (q[i] - p[i]));
  }
  if (times.length < 4) return true;
  times.sort((a, b) => a - b);
  return times.slice(1).every((t, j) => grid.fluid(p.map((x, i) => x + (q[i] - x) * (t + times[j]) / 2)));
}

export function streamlines({ grid, velocity, levels }, pool = {}, n=6) {
  if (![6,8,10].includes(n)) throw RangeError('유선 시작점 수 오류');
  const offsets = pool.lineOffsets?.length===n*n+1 ? pool.lineOffsets : new Uint32Array(n*n+1);
  const buffer=(a,size)=>a?.length===size?a:new Float32Array(size);
  const speeds=levels ? [] : buffer(pool.lineSpeedRatio,n*n*640);
  const blocks=levels?.map(l=>l.grid);
  const ratio=blocks ? blocks.at(-1).D/grid.D : 1;
  const points=blocks ? [] : buffer(pool.linePositions,n*n*640*3);
  function locate(p) {
    if(!blocks) return {grid,velocity,local:p};
    const pos=grid.world(...p);
    const g=levelsAt(blocks,pos);
    return {grid:g,velocity:levels[blocks.indexOf(g)].velocity,local:g.local(...pos)};
  }
  function clear(p,q) {
    if(!blocks) return clearSegment(grid,p,q);
    const {grid:g,local}=locate(p);
    return clearSegment(g,local,g.local(...grid.world(...q)));
  }
  let count = 0, line = 0;
  const direction = p => {
    const cell=locate(p);
    const u=interpolate(cell.grid,cell.velocity,cell.local,3);
    if (!u) return;
    const speed = Math.hypot(...u);
    if (Number.isFinite(speed) && speed >= 1e-4) return {unit:u.map(v => v / speed),ratio:speed/U};
  };
  const seed = i => 2 * grid.D - 0.5 + (i - (n-1)/2) * grid.D * (n===6?.34:1.7/(n-1));
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < n; k++) {
      offsets[line++] = count;
      let p = [1, seed(j), seed(k)];
      for (let step = 0; step < 640*ratio; step++) {
        if (blocks) points.push(...grid.world(...p));
        else points.set(grid.world(...p),3*count);
        speeds[count++] = 0;
        if(step+1===640*ratio)break;
        const a = direction(p);
        if (!a) break;
        const mid = p.map((v, i) => v + 0.25 * a.unit[i]/ratio);
        if (!clear(p,mid)) break;
        const b = direction(mid);
        if (!b) break;
        const q = p.map((v, i) => v + 0.5 * b.unit[i]/ratio);
        if (!clear(p,q)) break;
        speeds[count-1]=b.ratio;
        p = q;
      }
    }
  }
  offsets[line] = count;
  if (blocks) {
    const out=pool.linePositions?.length>=points.length ? pool.linePositions : new Float32Array(points.length);
    out.set(points);
    const ratios=buffer(pool.lineSpeedRatio,count);
    ratios.set(speeds);
    return {linePositions:out,lineOffsets:offsets,lineSpeedRatio:ratios};
  }
  return { linePositions: points, lineOffsets: offsets, lineSpeedRatio:speeds };
}
