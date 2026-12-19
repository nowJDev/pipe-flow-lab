// D3Q19 격자의 이동·BGK 충돌과 경계 외삽, 수렴 및 안정성 판정을 수행한다.
import { inlet as channelProfile } from './domain.js';
import { U, tau } from './conditions.js';
import { loadPlan } from './loads.js';
export { U };
export const rampSteps = 640;
const axes = [[1,0,0], [0,1,0], [0,0,1], [1,1,0], [1,-1,0], [1,0,1], [1,0,-1], [0,1,1], [0,1,-1]];
export const directions = [[0,0,0], ...axes.flatMap(v => [v, v.map(a => -a)])];
export const opposite = directions.map((_, i) => i === 0 ? 0 : i % 2 ? i + 1 : i - 1);
export const weights = directions.map((_, i) => i === 0 ? 1 / 3 : i <= 6 ? 1 / 18 : 1 / 36);
const cx = directions.map(v => v[0]);
const cy = directions.map(v => v[1]);
const cz = directions.map(v => v[2]);

function equilibrium(i, rho, x, y, z) {
  const dot = cx[i] * x + cy[i] * y + cz[i] * z;
  return weights[i] * rho * (1 + 3 * dot + 4.5 * dot * dot - 1.5 * (x*x + y*y + z*z));
}

const fraction = q => q < 0.5 ? 2*q : 0.5/q;

export function reflect(q, outgoing, returning, behind) {
  const other = q < 0.5 ? behind ?? outgoing : returning;
  return other + fraction(q) * (outgoing-other);
}

// 형상과 각도가 고정된 동안 각 방향에서 읽을 분포 인덱스도 같다.
export function planLinks({ size, nx, ny, nz, solid, index, boundary, channel }, gpu = false, compact = false) {
  const links = gpu ? new Uint32Array(compact ? size : size * 19).fill(0xffffffff) : new Int32Array(size * 19);
  const exceptions = [];
  const row = new Uint32Array(19);
  const wall = [];
  const cells = [];
  const ends = [];
  const mirror = [0,1,2,3].map(mask => directions.map(([a,b,c]) =>
    directions.findIndex(([x,y,z]) => x === a && y === (mask & 1 ? -b : b) && z === (mask & 2 ? -c : c))));
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      ends.push(index(0, y, z), index(nx - 1, y, z));
      for (let x = 1; x < nx - 1; x++) {
        const k = index(x, y, z);
        if (solid[k]) continue;
        if (!gpu) cells.push(k);
        let special = y===0 || y===ny-1 || z===0 || z===nz-1;
        for (let i = 0; i < 19; i++) {
          const a = y - cy[i], b = z - cz[i];
          const flipY = a < 0 || a >= ny, flipZ = b < 0 || b >= nz;
          const src = channel && flipY ? k : index(x - cx[i], flipY ? y : a, flipZ ? z : b);
          const dir = channel ? (flipY ? opposite[i] : i) : mirror[Number(flipY) + 2 * Number(flipZ)][i];
          if (boundary && i) {
            const out = opposite[i];
            const q = boundary.distance(k,out);
            if (q) {
              const back = k + cx[i] + nx*(cy[i] + (channel?0:ny*cz[i]));
              const addr = (cell,j) => gpu ? j*size+cell : cell*19+j;
              const loc = wall.length;
              wall.push(addr(k,out),q<0.5 ? addr(back,out) : addr(k,i),fraction(q));
              special = true;
              if (compact) row[i] = 0x80000000 + loc;
              else links[addr(k,i)] = gpu ? 0x80000000 + links.length + loc : ~loc;
              continue;
            }
            if (solid[src]) throw Error('고체 경계 교점 누락 · '+k+'/'+out);
          }
          if (gpu) {
            if (solid[src]) special = true;
            const id = solid[src] ? opposite[i]*size+k : dir*size+src;
            if (compact) row[i] = id;
            else links[i*size+k] = id;
          }
          else links[19 * k + i] = solid[src] ? 19 * k + opposite[i] : 19 * src + dir;
        }
        if (compact) {
          links[k] = special ? size+exceptions.length : 0;
          if (special) exceptions.push(...row);
        }
      }
    }
  }
  if (compact) {
    const start = size+exceptions.length;
    const packed = new Uint32Array(start+wall.length);
    packed.set(links);
    for (let i=0;i<exceptions.length;i++) {
      const e=exceptions[i];
      packed[size+i] = e>=0x80000000 ? e+start : e;
    }
    encodeWalls(packed,start,wall);
    return {links:packed,ends};
  }
  if (gpu && wall.length) {
    const packed = new Uint32Array(links.length+wall.length);
    packed.set(links);
    encodeWalls(packed,links.length,wall);
    return {links:packed,ends};
  }
  return { links, cells: Int32Array.from(cells), ends, wall:Float64Array.from(wall) };
}

export function encodeWalls(packed,offset,wall) {
  const f = new Float32Array(packed.buffer);
  for (let j=0;j<wall.length;j+=3) {
    packed[offset+j]=wall[j];
    packed[offset+j+1]=wall[j+1];
    f[offset+j+2]=wall[j+2];
  }
}

export function lattice(grid, config = {}) {
  const { ramp:duration=config.rampSteps??rampSteps, conditions:c }=config;
  const speed=config.initialSpeed??c?.uLat??U;
  const plan=c?.requestLoads && !config.loadError ? loadPlan(grid,c.reference.originD) : null;
  const { size, solid, D } = grid;
  const { links, cells, ends, wall } = planLinks(grid);
  const rho = new Float64Array(size).fill(1);
  const velocity = new Float64Array(3 * size);
  let input = new Float32Array(19 * size);
  let output = new Float32Array(input.length);
  const omega = 1 / tau(D,c);
  const f = new Float64Array(19);
  let steps = 0;
  let inflow = duration ? 0 : speed;
  const uniform = directions.map((_, i) => equilibrium(i, 1, inflow, 0, 0));
  for (let k = 0; k < size; k++) {
    if (solid[k]) continue;
    input.set(uniform, 19 * k);
    velocity[3 * k] = inflow;
  }

  function boundaries() {
    for (let j = 0; j < ends.length; j++) {
      const k = ends[j];
      const inlet = j % 2 === 0;
      const a = k + (inlet ? 1 : -1);
      const x = velocity[3*a], y = velocity[3*a+1], z = velocity[3*a+2];
      rho[k] = inlet ? rho[a] : 1;
      let bx = velocity[3*k] = inlet ? inflow : x;
      if(grid.channel) {
        if(inlet) bx=velocity[3*k]=inflow*channelProfile(j/2,grid.ny);
        else {
          const dx=x-velocity[3*(a-1)];
          rho[k]=1+(1/omega-.5)*dx;
          bx=velocity[3*k]=x+dx;
        }
      }
      const by = velocity[3*k+1] = inlet ? 0 : y;
      const bz = velocity[3*k+2] = inlet ? 0 : z;
      for (let i = 0; i < 19; i++) {
        output[19*k+i] = equilibrium(i, rho[k], bx, by, bz) + output[19*a+i] - equilibrium(i, rho[a], x, y, z);
      }
    }
  }

  function step() {
    if(steps>=duration) plan?.add(input);
    const target = steps < duration ? speed * (1 - Math.cos(Math.PI * (steps+1) / duration)) / 2 : speed;
    steps++;
    const du = target - inflow;
    inflow = target;
    for (let n = 0; n < cells.length; n++) {
      const k = cells[n];
      const base = 19 * k;
      let r = 0;
      for (let i = 0; i < 19; i++) {
        const idx = links[base+i];
        if (idx >= 0) f[i] = input[idx];
        else {
          const j = ~idx;
          const other = input[wall[j+1]];
          f[i] = other + wall[j+2]*(input[wall[j]]-other);
        }
        r += f[i];
      }
      if (!(r > 0 && Number.isFinite(r))) throw Error('격자 밀도가 유효 범위를 벗어났습니다.');
      rho[k] = r;
      const x = (f[1]-f[2]+f[7]-f[8]+f[9]-f[10]+f[11]-f[12]+f[13]-f[14])/r;
      const y = velocity[3*k+1] = (f[3]-f[4]+f[7]-f[8]-f[9]+f[10]+f[15]-f[16]+f[17]-f[18])/r;
      const z = velocity[3*k+2] = (f[5]-f[6]+f[11]-f[12]-f[13]+f[14]+f[15]-f[16]-f[17]+f[18])/r;
      const speed2 = x*x + y*y + z*z;
      if (!(speed2 + du * (2 * x + du) <= 0.25 ** 2 / 3)) throw Error('국소 마하수 한계 0.25를 초과했습니다.');
      const common = 1 - 1.5 * speed2;
      // 충돌 후 feq(u + Δu) − feq(u)를 더한다. 반대 방향 쌍의 짝수 항을 공유한다.
      const commonDelta = -1.5 * du * (2 * x + du);
      velocity[3*k] = x + du;
      output[base] = f[0] + omega * (r * common / 3 - f[0]) + r * commonDelta / 3;
      // 반대 방향 한 쌍은 내적의 부호만 다르다.
      for (let i = 1; i < 19; i += 2) {
        const dot = 3 * (cx[i] * x + cy[i] * y + cz[i] * z);
        const even = common + 0.5 * dot * dot;
        const scale = weights[i] * r;
        const delta = 3 * cx[i] * du;
        const evenDelta = commonDelta + delta * (dot + 0.5 * delta);
        output[base+i] = f[i] + omega * (scale * (even + dot) - f[i]) + scale * (evenDelta + delta);
        output[base+i+1] = f[i+1] + omega * (scale * (even - dot) - f[i+1]) + scale * (evenDelta - delta);
      }
    }
    boundaries();
    [input, output] = [output, input];
  }

  return { grid, rho, velocity, links, step, takeLoads:plan?.take, check: createCheck(rho, velocity, ends) };
}

export function createCheck(rho, velocity, ends) {
  const previous = new Float64Array(velocity.length);
  return function check() {
    let change = 0, norm = 0, incoming = 0, outgoing = 0;
    for (let i = 0; i < velocity.length; i++) {
      change += (velocity[i] - previous[i]) ** 2;
      norm += velocity[i] ** 2;
    }
    previous.set(velocity);
    for (let j = 0; j < ends.length; j += 2) {
      const a = ends[j] + 1, b = ends[j+1] - 1;
      incoming += rho[a] * velocity[3*a];
      outgoing += rho[b] * velocity[3*b];
    }
    return { residual: Math.sqrt(change / Math.max(norm, 1e-20)),
      fluxImbalance: Math.abs(incoming - outgoing) / Math.max(Math.abs(incoming), 1e-10) };
  };
}
