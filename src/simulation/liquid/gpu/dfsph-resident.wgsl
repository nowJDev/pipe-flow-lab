// 공유 DFSPH 보정 커널 앞뒤에서 정지 원통의 접촉·이웃·점성·위치를 같은 GPU로 계산한다.
struct Parameters {
  centerRadius:vec4f,
  height:f32, d:f32, dt:f32, gravity:f32,
  viscosity:f32, kernel:f32,
}
@group(0) @binding(6) var<storage,read_write> position:array<vec4f>;
@group(0) @binding(7) var<storage,read_write> flags:atomic<u32>;
@group(0) @binding(8) var<uniform> config:Parameters;

fn gap(q:vec3f)->f32{
  return min(config.centerRadius.w-length(q.xz),q.y);
}
fn contact(i:u32,p:vec3f,after:bool){
  var projected=p;
  var wall=vec4f(0);
  if(config.centerRadius.w>0){
    let q=p-config.centerRadius.xyz;
    let distance=gap(q);
    let d=config.d;
    if(q.y>=config.height-0.5*d||distance<0.0){atomicOr(&flags,1u);}
    if(distance<1.4*d){
      let h=vec3f(0.00001,0,0);
      let g=vec3f(gap(q+h)-gap(q-h),gap(q+h.yxz)-gap(q-h.yxz),gap(q+h.yzx)-gap(q-h.yzx));
      let normal=g/max(length(g),1e-12);
      projected+=normal*max(0.0,0.5*d-distance);
      let weight=min(1.0,(1.4-distance/d)/0.9);
      wall=vec4f(normal,0.205*weight*weight);
      if(after&&wall.w>0.19){
        let v=vel[i].xyz;
        vel[i]=vec4f(v-normal*min(dot(v,normal),0.0),0);
      }
      if(gap(projected-config.centerRadius.xyz)<0.5*d-1e-7){atomicOr(&flags,2u);}
    }
  }
  rows[i].normal=wall;
  rows[i].wall=vec4f(0);
  position[i]=vec4f(projected,0);
}

@compute @workgroup_size(128)
fn initialize(@builtin(global_invocation_id) id:vec3u){
  if(id.x<info.n){contact(id.x,position[id.x].xyz,false);}
}

// 소규모 기준 시험은 행별 전수 탐색으로 고정한다. 절단된 행은 승인할 수 없다.
@compute @workgroup_size(128)
fn rebuild(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=info.n){return;}
  let start=i*96u;
  var end=start;
  let wall=rows[i].normal;
  var g=-2.0*wall.xyz*wall.w;
  var diag=0.0;
  var rho=config.kernel+wall.w;
  var diffusion=vec3f(0);
  let p=position[i].xyz;
  for(var j=0u;j<info.n;j++){
    if(i==j){continue;}
    let delta=(p-position[j].xyz)/config.d;
    let r2=dot(delta,delta);
    if(r2>=4.0){continue;}
    if(r2<1e-12){atomicOr(&flags,4u);continue;}
    if(end>=start+96u){atomicOr(&flags,8u);break;}
    let r=sqrt(r2);
    let q=1.0-0.25*r2;
    let w=0.44762328*(1.0-0.5*r)*(1.0-0.5*r);
    let grad=-delta*w/r;
    rho+=config.kernel*q*q*q;
    g+=grad;
    diag+=dot(grad,grad);
    diffusion+=w*r/(r2+0.01)*(vel[j].xyz-vel[i].xyz);
    edges[end]=vec4f(grad,f32(j));
    end++;
  }
  diag+=dot(g,g);
  if(!(diag>=1e-7)){atomicOr(&flags,16u);}
  rows[i].coeff=vec4f(rho,diag,f32(start),f32(end));
  rows[i].wall=vec4f(diffusion,0);
}

@compute @workgroup_size(128)
fn forces(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=info.n){return;}
  let diffusion=rows[i].wall.xyz;
  let factor=2.0*config.viscosity*config.dt/(config.d*config.d);
  vel[i]=vec4f(vel[i].xyz+factor*diffusion-vec3f(0,config.gravity*config.dt,0),0);
  rows[i].wall=vec4f(0);
}

@compute @workgroup_size(128)
fn advect(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=info.n){return;}
  let travel=vel[i].xyz*config.dt;
  if(length(travel)>=0.5*config.d){atomicOr(&flags,32u);}
  contact(i,position[i].xyz+travel,true);
}

@compute @workgroup_size(128)
fn finishGeometry(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=info.n){return;}
  position[i].w=rows[i].coeff.x;
  rows[i].wall=vec4f(0);
}
