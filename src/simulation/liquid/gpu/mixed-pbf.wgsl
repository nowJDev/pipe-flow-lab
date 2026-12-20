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
@compute @workgroup_size(64)
fn exchange(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&state)){return;}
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
}
