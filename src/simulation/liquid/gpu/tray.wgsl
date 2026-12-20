// 받침대의 면 유량, 공여 셀 한도와 보존 변수 갱신을 별도 디스패치로 계산한다.
struct Config {nx:u32,nz:u32,ratio:f32,g:f32}
@group(0) @binding(0) var<uniform> cfg:Config;
@group(0) @binding(1) var<storage,read> state:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> faces:array<vec4f>;
@group(0) @binding(3) var<storage,read_write> limit:array<f32>;
@group(0) @binding(4) var<storage,read_write> next:array<vec4f>;

fn readCell(i:i32,j:i32)->vec3f{
  let x=clamp(i,0,i32(cfg.nx)-1);
  let z=clamp(j,0,i32(cfg.nz)-1);
  let q=state[u32(x)+u32(z)*cfg.nx].xyz;
  return vec3f(q.x,select(q.y,-q.y,i!=x),select(q.z,-q.z,j!=z));
}
fn speed(h:f32,q:f32)->f32{
  if(h<=1e-12){return 0.;}
  return q/h;
}
fn flux(a:vec3f,b:vec3f,axis:u32)->vec4f{
  let u=speed(a.x,a[axis]);
  let v=speed(b.x,b[axis]);
  let s=max(abs(u)+sqrt(cfg.g*a.x),abs(v)+sqrt(cfg.g*b.x));
  var f=vec3f(a[axis]+b[axis],a.yz*u+b.yz*v)-s*(b-a);
  f[axis]+=.5*cfg.g*(a.x*a.x+b.x*b.x);
  return vec4f(f*(.5*cfg.ratio),0.);
}
@compute @workgroup_size(8,8)
fn transport(@builtin(global_invocation_id) id:vec3u){
  if(id.x>cfg.nx||id.y>cfg.nz){return;}
  let k=(id.x+id.y*(cfg.nx+1u))*2u;
  let i=i32(id.x);
  let j=i32(id.y);
  let q=readCell(i,j);
  if(id.y<cfg.nz){faces[k]=flux(readCell(i-1,j),q,1u);}
  if(id.x<cfg.nx){faces[k+1u]=flux(readCell(i,j-1),q,2u);}
}
@compute @workgroup_size(8,8)
fn restrictFlow(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=cfg.nx||id.y>=cfg.nz){return;}
  let k=(id.x+id.y*(cfg.nx+1u))*2u;
  let i=id.x+id.y*cfg.nx;
  let out=max(-faces[k].x,0.)+max(faces[k+2u].x,0.)+
    max(-faces[k+1u].x,0.)+max(faces[k+3u+2u*cfg.nx].x,0.);
  limit[i]=1.;
  if(out>state[i].x){limit[i]=state[i].x/out;}
}
fn limited(k:u32,a:u32,b:u32)->vec4f{
  let f=faces[k];
  if(f.x==0.){return f;}
  return f*limit[select(b,a,f.x>0.)];
}
@compute @workgroup_size(8,8)
fn update(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=cfg.nx||id.y>=cfg.nz){return;}
  let k=(id.x+id.y*(cfg.nx+1u))*2u;
  let i=id.x+id.y*cfg.nx;
  let x=limited(k,i-1u,i)-limited(k+2u,i,i+1u);
  let z=limited(k+1u,i-cfg.nx,i)-limited(k+3u+2u*cfg.nx,i,i+cfg.nx);
  next[i]=state[i]+x+z;
}
