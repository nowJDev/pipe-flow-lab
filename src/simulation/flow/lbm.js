// D3Q19 격자의 이동·다중 완화 충돌과 경계 외삽, 수렴 및 안정성 판정을 수행한다.
import { inlet as channelProfile } from './domain.js';
import { U, tau, collisionRates } from './conditions.js';
import { wallLink, returning, conserveRest } from './wall.js';
import { momentStep } from './moments.js';
import { cpuBalance } from './mass-balance.js';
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

function equilibrium(i, rho, x, y, z, shifted, dr=rho-1) {
  const dot = cx[i] * x + cy[i] * y + cz[i] * z;
  if(shifted)return weights[i]*(dr+rho*(3*dot+4.5*dot*dot-1.5*(x*x+y*y+z*z)));
  return weights[i] * rho * (1 + 3 * dot + 4.5 * dot * dot - 1.5 * (x*x + y*y + z*z));
}

// 비평형 분포의 짝수·홀수 성분을 분리한다. 외력은 호출자가 한 번만 더한다.
export function collisionStep(rates) {
  if(rates.collision==='mrt') return momentStep(directions,weights,rates);
  const {shear,odd}=rates;
  return (delta,out) => {
    out[0]=shear*delta[0];
    for(let i=1;i<19;i+=2){
      const a=.5*shear*(delta[i]+delta[i+1]);
      const b=.5*odd*(delta[i]-delta[i+1]);
      out[i]=a+b;
      out[i+1]=a-b;
    }
  };
}

const fraction = q => q < 0.5 ? 2*q : 0.5/q;

export function reflect(q, outgoing, returning, behind) {
  const other = q < 0.5 ? behind ?? outgoing : returning;
  return other + fraction(q) * (outgoing-other);
}

// 형상과 각도가 고정된 동안 각 방향에서 읽을 분포 인덱스도 같다.
export function planLinks(grid, gpu = false, compact = false) {
  const {size,nx,ny,nz,solid,index,boundary,channel}=grid;
  const extended=grid.solver?.wallRule==='quadratic';
  const counts=extended?{quadratic:0,linear:0,half:0}:undefined;
  if(extended && boundary) boundary.interpolation=counts;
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
              const addr = (cell,j) => gpu ? j*size+cell : cell*19+j;
              const loc = wall.length;
              wall.push(...wallLink(grid,k,out,i,directions[out],q,addr,counts));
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
  if(counts && channel && boundary) boundary.fallback=counts.half+counts.linear;
  if (compact) {
    const start = size+exceptions.length;
    const packed = new Uint32Array(start+wall.length);
    packed.set(links);
    for (let i=0;i<exceptions.length;i++) {
      const e=exceptions[i];
      packed[size+i] = e>=0x80000000 ? e+start : e;
    }
    encodeWalls(packed,start,wall,extended);
    return {links:packed,ends};
  }
  if (gpu && wall.length) {
    const packed = new Uint32Array(links.length+wall.length);
    packed.set(links);
    encodeWalls(packed,links.length,wall,extended);
    return {links:packed,ends};
  }
  return { links, cells: Int32Array.from(cells), ends, wall:Float64Array.from(wall) };
}

export function encodeWalls(packed,offset,wall,extended=false) {
  const f = new Float32Array(packed.buffer);
  for (let j=0;j<wall.length;j+=extended?5:3) {
    packed[offset+j]=wall[j];
    packed[offset+j+1]=wall[j+1];
    f[offset+j+2]=wall[j+2];
    if(extended) {
      packed[offset+j+3]=wall[j+3];
      f[offset+j+4]=wall[j+4];
    }
  }
}

export function lattice(grid, config = {}) {
  const { ramp:duration=config.rampSteps??rampSteps, conditions:c }=config;
  const shifted=config.solver?.population==='shifted';
  const speed=config.initialSpeed??c?.uLat??U;
  const { size, solid, D } = grid;
  const Storage=config.solver?.storage?.startsWith('f64')?Float64Array:Float32Array;
  // DFG 균일 채널의 분포·주소·두 속도장과 밀도를 할당하기 전에 상한을 확인한다.
  const minimum=size*(2*19*Storage.BYTES_PER_ELEMENT+19*4+7*8);
  if(grid.channel && minimum>768*2**20) throw Error('CPU 기준 격자 메모리 한도 초과');
  const plan=c?.requestLoads && !config.loadError ? loadPlan(grid,c.reference.originD,false,config.solver) : null;
  const { links, cells, ends, wall } = planLinks(grid);
  const extended=grid.solver?.wallRule==='quadratic';
  const rho = new Float64Array(size).fill(1);
  const velocity = new Float64Array(3 * size);
  let input = new Storage(19 * size);
  let output = new Storage(input.length);
  const omega = 1 / tau(D,c);
  const rates = collisionRates(config.solver,tau(D,c));
  const collide = rates.collision==='bgk'?null:collisionStep(rates);
  const deltaF=new Float64Array(19), change=new Float64Array(19);
  const f = new Float64Array(19);
  let steps = 0;
  let inflow = duration ? 0 : speed;
  const uniform = directions.map((_, i) => equilibrium(i, 1, inflow, 0, 0, shifted));
  for (let k = 0; k < size; k++) {
    if (solid[k]) continue;
    input.set(uniform, 19 * k);
    velocity[3 * k] = inflow;
  }

  const conservative=config.solver?.wallRule==='conservative';
  const mass=cpuBalance(grid,config,directions,opposite,input);
  function boundaries() {
    for (let j = 0; j < ends.length; j++) {
      const k = ends[j];
      const inlet = j % 2 === 0;
      const a = k + (inlet ? 1 : -1);
      const x = velocity[3*a], y = velocity[3*a+1], z = velocity[3*a+2];
      rho[k] = inlet ? rho[a] : 1;
      let bx = velocity[3*k] = inlet ? inflow : x;
      if(grid.channel) {
        if(inlet) {
          const target=inflow*channelProfile(j/2,grid.ny);
          bx=velocity[3*k]=config.solver?.inletRule==='face'?2*target-x:target;
        }
        else {
          const dx=x-velocity[3*(a-1)];
          rho[k]=1+(1/omega-.5)*dx;
          bx=velocity[3*k]=x+dx;
        }
      }
      const by = velocity[3*k+1] = inlet ? 0 : y;
      const bz = velocity[3*k+2] = inlet ? 0 : z;
      for (let i = 0; i < 19; i++) {
        output[19*k+i] = equilibrium(i, rho[k], bx, by, bz, shifted) + output[19*a+i] - equilibrium(i, rho[a], x, y, z, shifted);
      }
    }
  }

  function step() {
    mass?.move(input);
    if(steps>=duration) plan?.add(input);
    const target = steps < duration ? speed * (1 - Math.cos(Math.PI * (steps+1) / duration)) / 2 : speed;
    steps++;
    const du = target - inflow;
    inflow = target;
    for (let n = 0; n < cells.length; n++) {
      const k = cells[n];
      const base = 19 * k;
      let r = 0,leak=0;
      for (let i = 0; i < 19; i++) {
        const idx = links[base+i];
        if (idx >= 0) f[i] = input[idx];
        else {
          f[i] = returning(input,wall,~idx,extended);
          if(mass)leak+=f[i]-input[wall[~idx]];
        }
        r += f[i];
      }
      if(mass && grid.boundary.offsets[k]!==grid.boundary.offsets[k+1]){
        const old=f[0];
        if(conservative){
          conserveRest(f,leak,weights,shifted);
          r-=leak;
        }
        mass.reflect(leak,f[0]-old);
      }
      const dr=r;
      if(shifted)r++;
      if (!(r > 0 && Number.isFinite(r))) throw Error('격자 밀도가 유효 범위를 벗어났습니다.');
      rho[k] = r;
      const x = (f[1]-f[2]+f[7]-f[8]+f[9]-f[10]+f[11]-f[12]+f[13]-f[14])/r;
      const y = velocity[3*k+1] = (f[3]-f[4]+f[7]-f[8]-f[9]+f[10]+f[15]-f[16]+f[17]-f[18])/r;
      const z = velocity[3*k+2] = (f[5]-f[6]+f[11]-f[12]-f[13]+f[14]+f[15]-f[16]-f[17]+f[18])/r;
      const speed2 = x*x + y*y + z*z;
      if (!(speed2 + du * (2 * x + du) <= 0.25 ** 2 / 3)) throw Error('국소 마하수 한계 0.25를 초과했습니다.');
      const common = (shifted?0:1) - 1.5 * speed2;
      // 충돌 후 feq(u + Δu) − feq(u)를 더한다. 반대 방향 쌍의 짝수 항을 공유한다.
      const commonDelta = -1.5 * du * (2 * x + du);
      velocity[3*k] = x + du;
      if(collide) {
        for(let i=0;i<19;i++) deltaF[i]=equilibrium(i,r,x,y,z,shifted,dr)-f[i];
        collide(deltaF,change);
        for(let i=0;i<19;i++) {
          const dot=3*(cx[i]*x+cy[i]*y+cz[i]*z);
          const delta=3*cx[i]*du;
          output[base+i]=f[i]+change[i]+weights[i]*r*(commonDelta+delta*(1+dot+.5*delta));
        }
        continue;
      }
      output[base] = f[0] + omega * ((shifted?dr+r*common:r*common) / 3 - f[0]) + r * commonDelta / 3;
      // 반대 방향 한 쌍은 내적의 부호만 다르다.
      for (let i = 1; i < 19; i += 2) {
        const dot = 3 * (cx[i] * x + cy[i] * y + cz[i] * z);
        const even = common + 0.5 * dot * dot;
        const scale = weights[i] * r;
        const delta = 3 * cx[i] * du;
        const evenDelta = commonDelta + delta * (dot + 0.5 * delta);
        output[base+i] = f[i] + omega * ((shifted?weights[i]*(dr+r*(even+dot)):scale*(even+dot)) - f[i]) + scale * (evenDelta + delta);
        output[base+i+1] = f[i+1] + omega * ((shifted?weights[i]*(dr+r*(even-dot)):scale*(even-dot)) - f[i+1]) + scale * (evenDelta - delta);
      }
    }
    boundaries();
    [input, output] = [output, input];
  }

  // 수치 배열만 합산한다. 이전 속도장은 createCheck 내부의 동일 길이 배열이다.
  const bytes=[input,output,links,wall,cells,solid,rho,velocity,deltaF,change,f,plan?.data,plan?.reference,
    grid.boundary?.offsets,grid.boundary?.directions,grid.boundary?.q,grid.boundary?.qGeom];
  const allocatedBytes=[...new Set(bytes)].reduce((n,x)=>n+(x?.byteLength??0),velocity.byteLength+(mass?.allocatedBytes??0));
  return { massBalance:mass&&(()=>mass.read(input)), get populations(){return input;}, grid, allocatedBytes, storageBytes:Storage.BYTES_PER_ELEMENT, rho, velocity, links, step, takeLoads:plan?.take, check: createCheck(rho, velocity, ends) };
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
