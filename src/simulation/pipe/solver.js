// 온도와 압력 예제의 표면 확산을 명시적으로 적분하고 클릭 위치를 보간한다.
export const metrics = {
  temperature: { label: '온도', unit: '°C', base: 20, peak: 80, D: 1.2e-5, beta: 0.003, speed: 30 },
  pressureDemo: { label: '압력 분포 예제', unit: 'bar', base: 1, peak: 5, D: 2e-4, beta: 0.05, speed: 5 },
};

// 전체 확산의 비균일 표본열과 국소 확산의 균일 셀 중심을 구분한다.
function rowIndex(axis,u){
  if(u<=0)return 0;
  if(u>=1)return axis.length-1;
  let i=0,j=axis.length-1;
  while(j-i>1){
    const k=(i+j)>>1;
    if(axis[k]<=u)i=k;
    else j=k;
  }
  return i+(u-axis[i])/(axis[j]-axis[i]);
}

function stencil({ ns, nphi }, u, v, axis) {
  const x = axis ? rowIndex(axis,u) : Math.max(0, Math.min(ns - 1, u * ns - 0.5));
  const y = (v - Math.floor(v)) * nphi - 0.5;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const result = [];
  for (const [row, a] of [[i, 1 - (x - i)], [i + 1, x - i]]) {
    for (const [col, b] of [[j, 1 - (y - j)], [j + 1, y - j]]) {
      if (a * b > 0) result.push([row * nphi + (col + nphi) % nphi, a * b]);
    }
  }
  return result;
}

export function sample(grid, values, u, v, axis=values.axis) {
  return stencil(grid, u, v, axis).reduce((sum, [k, w]) => sum + values[k] * w, 0);
}

export function createField(grid, { D, beta, base, peak }) {
  const { neighbors, weights, ns, nphi, maxWeight } = grid;
  const dt = Math.min(0.25, 0.9 / (D * maxWeight + beta));
  let values = new Float64Array(ns * nphi).fill(base);
  let next = new Float64Array(values.length);
  let pins = [];
  let time = 0;
  function reset() {
    pins = [];
    time = 0;
    values.fill(base);
  }
  function source(u, v) {
    reset();
    pins = stencil(grid, u, v).map(([index]) => index);
    for (const k of pins) values[k] = peak;
  }
  function step(limit = dt) {
    const delta = Math.min(limit, dt);
    for (let k = 0; k < values.length; k++) {
      const q = values[k];
      let flux = 0;
      for (let j = 4 * k; j < 4 * k + 4; j++) flux += weights[j] * (values[neighbors[j]] - q);
      next[k] = q + delta * (D * flux - beta * (q - base));
    }
    for (const k of pins) next[k] = peak;
    [values, next] = [next, values];
    time += delta;
  }
  return { source, reset, step, get time() { return time; }, get values() { return values; } };
}

export const fullDuration = 4;

// 고정 경계 1과 0 사이의 1차원 열방정식 해. 선형 정상해에 과도항을 더한다.
function axialProfile(x, tau) {
  if (x >= 1) return 0;
  if (x <= 0) return 1;
  let q = 1 - x;
  for (let n = 1; ; n++) {
    const k = n * Math.PI;
    const decay = Math.exp(-k * k * tau);
    if (decay < 1e-10) break;
    q -= 2 * Math.sin(k * x) * decay / k;
  }
  return Math.max(0, Math.min(1, q));
}

// 호길이 기준으로 클릭의 양쪽을 분리하고 둘레 방향의 국소 차이를 표시한다.
export function createFullField(grid, { base, peak, reach = 1 }) {
  const { ns, nphi, length } = grid;
  const centers = Array.from({length:ns},(_,i)=>(i+.5)/ns);
  let values = new Float64Array(ns * nphi);
  const angular = new Float64Array(nphi);
  let time, center, left, right, pins;
  function reset() {
    time = 0;
    pins = [];
    values.fill(base);
  }
  function source(u, v) {
    reset();
    const axis=Float64Array.from(new Set([0,...centers,u,1])).sort();
    values=new Float64Array(axis.length*nphi).fill(base);
    values.axis=axis;
    center = length * u;
    left = center * reach;
    right = (length - center) * reach;
    for (let j = 0; j < nphi; j++) {
      angular[j] = Math.sin(Math.PI * ((j + 0.5) / nphi - v)) ** 2;
    }
    pins = stencil(grid, u, v, axis).map(([index]) => index);
    for (const k of pins) values[k] = peak;
  }
  function step(delta) {
    if (!pins.length || delta <= 0) return;
    time = Math.min(time + delta, fullDuration);
    const progress = time / fullDuration;
    // 두 구간은 같은 확산계수를 사용하고 긴 쪽을 기준으로 표시 시간을 정규화한다.
    const tau = time === fullDuration ? Infinity : Math.max(1e-5, 1.2 * progress ** 2.5);
    const contrast = 0.12 + 0.88 * Math.exp(-12 * progress);
    for (let i = 0; i < values.axis.length; i++) {
      const position = length * values.axis[i];
      const distance = position - center;
      const span = distance < 0 ? left : right;
      const q = distance === 0 ? 1 : span <= 0 ? 0
        : axialProfile(Math.abs(distance) / span, tau * (Math.max(left, right) / span) ** 2);
      const variation = contrast * q ** 5;
      for (let j = 0; j < nphi; j++) {
        values[i * nphi + j] = base + (peak - base) * (q - variation * angular[j]);
      }
    }
    for (const k of pins) values[k] = peak;
  }
  reset();
  return { get values(){return values;}, get axis(){return values.axis;},
    source, step, reset, get time() { return time; }, get done() { return time === fullDuration; } };
}

// 계산본은 배정밀도로 검사한다. 전송본의 반올림은 각 셀에서 독립적으로 대조한다.
export function inspectPipe(grid,solver,{base,peak},{u,v},sent){
  const {values,axis}=solver;
  const {nphi}=grid;
  let min=Infinity,max=-Infinity,finite=true,transfer=true;
  for(let i=0;i<values.length;i++){
    const x=values[i];
    if(!Number.isFinite(x))finite=false;
    min=Math.min(min,x);
    max=Math.max(max,x);
    if(sent&&sent[i]!==Math.fround(x))transfer=false;
  }
  const tol=Number.EPSILON*8*Math.max(1,Math.abs(base),Math.abs(peak));
  const pins=stencil(grid,u,v,axis);
  const point=sample(grid,values,u,v);
  const rounding=pins.reduce((sum,[k,w])=>sum+w*Math.abs(values[k]-Math.fround(values[k])),0);
  const diff=sent?Math.abs(sample(grid,sent,u,v,axis)-point):null;
  function end(at){
    if(!axis)return null;
    const offset=at?(axis.length-1)*nphi:0;
    let worst;
    for(let j=0;j<nphi;j++){
      const angle=(j+.5)/nphi;
      let target=base;
      // 끝단 자체에 놓인 소스는 해당 단면의 시간별 둘레 감쇠를 유지한다.
      if(at===u){
        if(pins.some(([k])=>k===offset+j))target=peak;
        else if(solver.time>0){
          const contrast=.12+.88*Math.exp(-12*solver.time/fullDuration);
          target=base+(peak-base)*(1-contrast*Math.sin(Math.PI*(angle-v))**2);
        }
      }
      const value=values[offset+j],error=Math.abs(value-target);
      if(!worst||error>worst.error||!Number.isFinite(error))worst={angle:angle*360,value,target,error};
    }
    return {...worst,count:nphi,valid:worst.error<=tol};
  }
  return {finite,range:{min,max,valid:finite&&min>=base-tol&&max<=peak+tol},
    source:{value:point,target:peak,error:Math.abs(point-peak),valid:Math.abs(point-peak)<=tol},
    transfer:sent?{valid:finite&&transfer&&diff<=rounding+tol,diff,rounding}:null,
    left:end(0),right:end(1)};
}
