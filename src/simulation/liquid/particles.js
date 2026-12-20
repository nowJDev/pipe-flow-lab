// 입자 ID와 물리량을 성분별 연속 배열에 저장한다.
export const fields='x y z u v w oldX oldY oldZ rho lambda dx dy dz gx gy gz diag solid nx ny nz wallU wallV wallW'.split(' ');
export const timedPBF=s=>(s.mode==='realtime'||s.mode==='precision'||s.specialBatch===true)&&s.model==='pbf';
export function particles(capacity,d) {
  if(!(d>0&&Number.isFinite(d)&&capacity>=1))throw RangeError('입자 설정을 확인하세요.');
  const s={capacity,d,n:0,time:0,step:0,g:9.81,maxSpeed:0,unit:d**3*1e6,iterations:4,
    phase:new Uint8Array(capacity),id:new Uint32Array(capacity),serial:0,classes:[],streamId:1,stream:new Uint32Array(capacity)};
  for(const name of fields)s[name]=new Float32Array(capacity);
  return s;
}
export function add(s,x,y,z,u=0,v=0,w=0,phase=0){
  if(s.n>=s.capacity)return -1;
  const i=s.n++;
  s.x[i]=x;s.y[i]=y;s.z[i]=z;s.u[i]=u;s.v[i]=v;s.w[i]=w;
  s.classes[i]=null;s.stream[i]=0;
  s.phase[i]=phase;s.id[i]=++s.serial;
  return i;
}
export function save(s){
  s.oldX.set(s.x.subarray(0,s.n));
  s.oldY.set(s.y.subarray(0,s.n));
  s.oldZ.set(s.z.subarray(0,s.n));
}
export function finish(s,dt) {
  let max=0,excess=0;
  for(let i=0;i<s.n;i++){
    const v2=s.u[i]**2+s.v[i]**2+s.w[i]**2;
    max=Math.max(max,v2);
    excess=Math.max(excess,s.rho[i]-1);
    if(!Number.isFinite(v2+s.x[i]+s.y[i]+s.z[i]+excess))throw Error('비유한 입자 상태');
  }
  s.maxSpeed=Math.sqrt(max);
  s.compression=excess;
  s.time=timedPBF(s)?(Math.round(s.time*1e6)+Math.round(dt*1e6))/1e6:s.time+dt;
  s.step++;
}
export function timeStep(s,wall=0) {
  return Math.min(1/240,.25*s.d/(s.maxSpeed+wall||.001),Math.sqrt(.25*s.d/(Math.abs(s.g)||.001)));
}
export function stepMicros(s,wall=0,budget=Infinity,factor=1){
  const jet=s.pour?s.rate*1e-6/(Math.PI*.008**2):0;
  if(!Number.isFinite(s.maxSpeed+wall+jet+s.g)||Math.min(s.maxSpeed,wall,jet)<0)
    throw RangeError('유효하지 않은 속도 상한');
  // 단일 GPU 기록에 들어가는 입자는 최대 8개다. CPU 기준도 같은 상한으로 적분한다.
  const births=s.specialBatch&&jet?8*s.unit/s.rate:Infinity;
  const limit=.25*s.d;
  const dt=Math.min(1/240,births,limit/(s.maxSpeed+wall),Math.sqrt(limit/Math.abs(s.g)),limit/jet);
  if(!(factor>0&&factor<=1&&dt*factor>=1e-6))throw RangeError('안정 시간 간격이 1 µs 미만입니다.');
  if(!(budget>=0))throw RangeError('시간 예산을 확인하세요.');
  // 249 µs를 초로 바꿨다가 그대로 내림하면 248이 될 수 있다.
  const floorUs=span=>{
    const nearest=Math.round(span*1e6);
    return nearest/1e6<=span?nearest:nearest-1;
  };
  // GPU selectDt와 같이 마지막 두 구간을 나눠 위치 차분의 속도 증폭을 피한다.
  const cap=floorUs(dt*factor),left=floorUs(budget*factor);
  return left>cap&&left<2*cap?Math.floor(left/2):Math.min(cap,left);
}
