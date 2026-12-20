// 격벽을 제외한 혼합 이웃 목록에서 대칭 커널과 질량 가중 보정량을 구한다.
struct Particle {
  p:vec3f, mass:f32,
  wall:vec3f, solid:f32,
  start:u32, end:u32, reserve:u32, id:u32,
  velocity:vec3f, viscosityFactor:f32
}
struct Output {
  displacement:vec3f, rho:f32,
  viscosity:vec3f, id:u32
}
@group(0) @binding(0) var<storage,read> state:array<Particle>;
@group(0) @binding(1) var<storage,read> edges:array<u32>;
@group(0) @binding(2) var<storage,read_write> constraints:array<vec2f>;
@group(0) @binding(3) var<storage,read_write> result:array<Output>;
const kernel=1.0/(1.0+6.0*0.421875+12.0*0.125+8.0*0.015625);
fn scale(m:f32)->f32{return select(1.,2.,m==8.);}
fn support(m:f32)->f32{return select(.25,.0625,m==8.);}
fn weights(a:f32,b:f32,r2:f32)->vec2f{
  let d=vec2f(support(a),support(b));
  let q=max(vec2f(),vec2f(1.)-d*r2);
  let q2=q*q/vec2f(a,b);
  return kernel*vec2f(.5*dot(q,q2),-3.*dot(d,q2));
}
@compute @workgroup_size(64)
fn density(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&state)){return;}
  let a=state[i];
  var rho=kernel+a.solid;
  var diagonal=0.;
  var gradient=-2.*a.solid/scale(a.mass)*a.wall;
  for(var k=a.start;k<a.end;k++){
    let b=state[edges[k]];
    let x=(a.p-b.p)*400.;
    let r2=dot(x,x);
    let w=weights(a.mass,b.mass,r2);
    rho+=b.mass*w.x;
    gradient+=b.mass*w.y*x;
    diagonal+=b.mass*w.y*w.y*r2;
  }
  let denom=diagonal+(dot(gradient,gradient)+.12*support(a.mass))/a.mass;
  constraints[i]=vec2f(-max(0.,rho-1.)/denom,rho);
}
@group(0) @binding(4) var<storage,read_write> peaks:array<vec2f>;
var<workgroup> pressurePeak:atomic<u32>;
var<workgroup> shiftPeak:atomic<u32>;
fn accumulate(value:vec2f){
  atomicMax(&pressurePeak,bitcast<u32>(value.x));
  atomicMax(&shiftPeak,bitcast<u32>(value.y));
}
fn maxima()->vec2f{
  return bitcast<vec2f>(vec2u(atomicLoad(&pressurePeak),atomicLoad(&shiftPeak)));
}
fn exchangePair(i:u32){
  let a=state[i];
  let l=constraints[i];
  var shift=-2.*l.x*a.solid/(scale(a.mass)*a.mass)*a.wall;
  var viscosity=vec3f();
  for(var k=a.start;k<a.end;k++){
    let j=edges[k];
    let b=state[j];
    let x=(a.p-b.p)*400.;
    let r2=dot(x,x);
    let w=weights(a.mass,b.mass,r2);
    let speed=a.viscosityFactor*b.mass*w.x;
    viscosity+=speed*(b.velocity-a.velocity);
    let minimum=select(.48*(scale(a.mass)+scale(b.mass)),select(1.77,2.19,a.mass==b.mass),a.reserve+b.reserve>0u);
    if(r2>1e-16&&r2<minimum*minimum){
      shift+=.36*(minimum/sqrt(r2)-1.)*b.mass/(a.mass+b.mass)*x;
    }
    shift+=w.y*(l.x*b.mass+constraints[j].x*a.mass)/a.mass*x;
  }
  result[i]=Output(shift,l.y,viscosity,a.id);
  let unit=scale(a.mass);
  accumulate(vec2f(max(0.,l.y-1.),dot(shift,shift)/(unit*unit)));
}
@compute @workgroup_size(64)
fn exchange(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_index) lane:u32){
  if(gid.x<arrayLength(&state)){exchangePair(gid.x);}
  workgroupBarrier();
  if(lane==0u){peaks[1u+gid.x/64u]=maxima();}
}
// 각 그룹의 마지막 입자까지 기록된 뒤 별도 패스에서 두 최댓값을 확정한다.
@compute @workgroup_size(64)
fn reducePeaks(@builtin(local_invocation_index) lane:u32){
  for(var i=lane+1u;i<arrayLength(&peaks);i+=64u){accumulate(peaks[i]);}
  workgroupBarrier();
  if(lane==0u){peaks[0]=maxima();}
}
