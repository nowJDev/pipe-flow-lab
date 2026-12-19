// 셀별 연결 목록을 재구축해 PBF 밀도와 위치 보정을 병렬 계산한다.
struct Point { p:vec4f, v:vec4f }
struct Wall { n:vec4f, base:vec4f }
@group(0) @binding(0) var<storage,read> src:array<Point>;
@group(0) @binding(1) var<storage,read_write> dst:array<Point>;
@group(0) @binding(2) var<storage,read> walls:array<Wall>;
@group(0) @binding(3) var<storage,read_write> heads:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> links:array<u32>;
@group(0) @binding(5) var<storage,read_write> info:array<vec2f>;
@group(0) @binding(6) var<uniform> cfg:vec4f;

fn cell(x:vec3f)->vec3i {return vec3i(floor(x/(2.*cfg.y)));}
fn hash(c:vec3i)->u32 {
  let h=vec3u(c)*vec3u(73856093u,19349663u,83492791u);
  return (h.x^h.y^h.z)%arrayLength(&heads);
}
@compute @workgroup_size(64)
fn insert(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i<u32(cfg.x)){links[i]=atomicExchange(&heads[hash(cell(src[i].p.xyz))],i+1u);}
}
fn visit(i:u32,mode:u32)->vec4f{
  let x=src[i].p.xyz;
  let c=cell(x);
  let wall=walls[i];
  var rho=0.193939394+wall.n.w;
  var diag=0.;
  var grad=-2.*wall.n.w*wall.n.xyz;
  var change=vec3f(0.);
  if(mode==1u){change=grad*info[i].x;}
  for(var k=0;k<27;k++){
    let key=c+vec3i(k%3,k/3%3,k/9)-vec3i(1);
    var link=atomicLoad(&heads[hash(key)]);
    while(link>0u){
      let j=link-1u;
      link=links[j];
      if(i==j || any(cell(src[j].p.xyz)!=key)){continue;}
      let dp=(x-src[j].p.xyz)/cfg.y;
      let r2=dot(dp,dp);
      if(r2>=4.){continue;}
      if(wall.base.w!=walls[j].base.w && dot(wall.n.xyz,walls[j].n.xyz)< -0.5){continue;}
      let q=1.-r2*.25;
      let w=.193939394*q*q*q;
      let r=sqrt(max(r2,1e-10));
      let g=dp*(-.44762328*(1.-.5*r)*(1.-.5*r)/r);
      if(mode==0u){rho+=w;grad+=g;diag+=dot(g,g);}
      if(mode==1u){change+=(info[i].x+info[j].x)*g;}
      if(mode==2u){change+=cfg.w*w*(src[j].v.xyz-src[i].v.xyz);}
    }
  }
  if(mode==0u){return vec4f(-max(0.,rho-1.)/(diag+dot(grad,grad)+.03),rho,0.,0.);}
  return vec4f(change,0.);
}
@compute @workgroup_size(64)
fn density(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i<u32(cfg.x)){info[i]=visit(i,0u).xy;}
}
@compute @workgroup_size(64)
fn correct(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=u32(cfg.x)){return;}
  let dx=visit(i,1u).xyz;
  var p=src[i].p.xyz+dx*cfg.y*min(.72,.23/max(length(dx),1e-8));
  let b=walls[i];
  let gap=cfg.y*max(0.,.9-.9*sqrt(b.n.w/.205));
  p+=b.n.xyz*max(0.,dot(b.base.xyz-p,b.n.xyz)-gap);
  dst[i]=Point(vec4f(p,info[i].y),src[i].v);
}
@compute @workgroup_size(64)
fn velocity(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i<u32(cfg.x)){
    dst[i]=Point(vec4f(src[i].p.xyz,info[i].y),vec4f((src[i].p.xyz-src[i].v.xyz)/cfg.z,0.));
  }
}
@compute @workgroup_size(64)
fn diffuse(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i<u32(cfg.x)){dst[i]=Point(src[i].p,src[i].v+visit(i,2u));}
}
