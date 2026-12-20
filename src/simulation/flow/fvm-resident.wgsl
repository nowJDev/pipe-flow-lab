// 완전 발달 채널에서 압력 구배·벽 점성·운동량 잔차와 셀 양끝의 수지를 장치에 유지한다.
struct Input {
  nx:u32, ny:u32, nz:u32, count:u32,
  source:f32, fluxScale:f32, shearScale:f32, forceScale:f32,
  diffusion:f32, inletU:f32, pressureDrop:f32, alpha:f32
}
@group(0) @binding(0) var<uniform> cfg:Input;
@group(0) @binding(1) var<storage,read> old:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> next:array<vec4f>;
@group(0) @binding(3) var<storage,read_write> history:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> iteration:u32;

@compute @workgroup_size(64)
fn momentum(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=cfg.count){return;}
  let first=iteration==0;
  let y=(i/cfg.nx)%cfg.ny;
  let x=i%cfg.nx;
  let u=select(old[i].x,cfg.inletU,first);
  var rhs=cfg.source;
  var diagonal=2.0;
  if(y>0){rhs+=select(old[i-cfg.nx].x,cfg.inletU,first);}
  else{diagonal+=1.0;}
  if(y+1<cfg.ny){rhs+=select(old[i+cfg.nx].x,cfg.inletU,first);}
  else{diagonal+=1.0;}
  let residual=rhs-diagonal*u;
  let updated=u+cfg.alpha*residual/diagonal;
  let p=cfg.pressureDrop*(1.0-(f32(x)+0.5)/f32(cfg.nx));
  next[i]=vec4f(updated,p,residual*cfg.diffusion,updated*cfg.fluxScale);
}

@compute @workgroup_size(1)
fn summary(){
  var sum=vec4f(0);
  var correction=vec4f(0);
  for(var i=0u;i<cfg.count;i++){
    let x=i%cfg.nx;
    let y=(i/cfg.nx)%cfg.ny;
    let state=next[i];
    var upstream=state.w;
    if(x>0){upstream=next[i-1].w;}
    let imbalance=upstream-state.w;
    let wall=y==0||y+1==cfg.ny;
    let shear=select(0.0,state.x*cfg.shearScale,wall);
    let lift=select(-state.y,state.y,y+1==cfg.ny);
    let term=vec4f(state.z*state.z,imbalance*imbalance,shear,select(0.0,lift,wall))-correction;
    let value=sum+term;
    correction=(value-sum)-term;
    sum=value;
  }
  history[iteration]=vec4f(sqrt(sum.xy),sum.zw*cfg.forceScale);
  iteration++;
}
