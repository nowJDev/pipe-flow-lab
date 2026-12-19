// D3Q19 격자의 이동·BGK 충돌과 경계 외삽, 수렴 및 안정성 판정을 수행한다.
export const U = 0.065;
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

// 형상과 각도가 고정된 동안 각 방향에서 읽을 분포 인덱스도 같다.
export function planLinks({ size, nx, ny, nz, solid, index }, gpu = false) {
  const links = gpu ? new Uint32Array(size * 19).fill(0xffffffff) : new Int32Array(size * 19);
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
        for (let i = 0; i < 19; i++) {
          const a = y - cy[i], b = z - cz[i];
          const flipY = a < 0 || a >= ny, flipZ = b < 0 || b >= nz;
          const src = index(x - cx[i], flipY ? y : a, flipZ ? z : b);
          const dir = mirror[Number(flipY) + 2 * Number(flipZ)][i];
          if (gpu) links[i * size + k] = solid[src] ? opposite[i] * size + k : dir * size + src;
          else links[19 * k + i] = solid[src] ? 19 * k + opposite[i] : 19 * src + dir;
        }
      }
    }
  }
  return { links, cells: Int32Array.from(cells), ends };
}

export function lattice(grid, { rampSteps: duration = rampSteps } = {}) {
  const { size, solid, D } = grid;
  const { links, cells, ends } = planLinks(grid);
  const rho = new Float64Array(size).fill(1);
  const velocity = new Float64Array(3 * size);
  let input = new Float32Array(19 * size);
  let output = new Float32Array(input.length);
  const omega = 1 / (0.5 + 3 * U * D / 30);
  const f = new Float64Array(19);
  let steps = 0;
  let inflow = duration ? 0 : U;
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
      const bx = velocity[3*k] = inlet ? inflow : x;
      const by = velocity[3*k+1] = inlet ? 0 : y;
      const bz = velocity[3*k+2] = inlet ? 0 : z;
      for (let i = 0; i < 19; i++) {
        output[19*k+i] = equilibrium(i, rho[k], bx, by, bz) + output[19*a+i] - equilibrium(i, rho[a], x, y, z);
      }
    }
  }

  function step() {
    const target = steps < duration ? U * (1 - Math.cos(Math.PI * ++steps / duration)) / 2 : U;
    const du = target - inflow;
    inflow = target;
    for (let n = 0; n < cells.length; n++) {
      const k = cells[n];
      const base = 19 * k;
      let r = 0;
      for (let i = 0; i < 19; i++) {
        f[i] = input[links[base+i]];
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

  return { grid, rho, velocity, links, step, check: createCheck(rho, velocity, ends) };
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
