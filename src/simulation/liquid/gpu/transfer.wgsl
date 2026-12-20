// 자동 이송의 후보별 입구 교차 시각과 두 수평 방향의 보정 거리 제곱을 계산한다.
struct Flight {
  originGravity:vec4f,
  velocity:vec4f,
  center:vec4f,
  normal:vec4f,
}
@group(0) @binding(0) var<storage,read> flights:array<Flight>;
@group(0) @binding(1) var<storage,read_write> costs:array<vec4f>;

@compute @workgroup_size(64)
fn assess(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=arrayLength(&flights)){return;}
  let f=flights[i];
  let relative=f.originGravity.xyz-f.center.xyz;
  let a=-.5*f.originGravity.w*f.normal.y;
  let b=dot(f.velocity.xyz,f.normal.xyz);
  let c=dot(relative,f.normal.xyz);
  let d=b*b-4.*a*c;
  costs[i]=vec4f(0.);
  if(d<0.){return;}
  var t=0.;
  if(abs(a)<1e-10){
    if(b>=0.){return;}
    t=-c/b;
  }else{
    t=(-b-sqrt(d))/(2.*a);
  }
  if(t<=0.||b+2.*a*t>=0.){return;}
  let delta=relative.xz+t*f.velocity.xz;
  costs[i]=vec4f(delta,t,dot(delta,delta));
}
