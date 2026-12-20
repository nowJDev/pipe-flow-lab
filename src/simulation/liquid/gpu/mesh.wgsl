// 32³·64³·96³ 격자의 정수 누적장과 배타적 누적합으로 한도 안에서만 등면을 기록한다.
struct Particle { p:vec4f, v:vec4f, normal:vec4f, wall:vec4f }
struct Config { origin:vec4f, cup:vec4f, fluid:vec4f, limits:vec4u }
struct Vertex { position:vec4f, normal:vec4f }
@group(0) @binding(0) var<uniform> cfg:Config;
@group(0) @binding(1) var<storage,read> src:array<Particle>;
@group(0) @binding(2) var<storage,read_write> field:array<atomic<u32>>;
@group(0) @binding(3) var<storage,read> table:array<i32>;
@group(0) @binding(4) var<storage,read_write> cells:array<vec2u>;
@group(0) @binding(5) var<storage,read_write> sums:array<u32>;
@group(0) @binding(6) var<storage,read_write> vertex:array<Vertex>;
@group(0) @binding(7) var<storage,read_write> args:array<u32>;
fn corner(k:u32)->u32{
 let n=cfg.limits.z;
 return array<u32,8>(0,1,n+1,n,n*n,n*n+1,n*n+n+1,n*n+n)[k];
}
const edges=array<vec2u,12>(vec2u(0,1),vec2u(1,2),vec2u(2,3),vec2u(3,0),
 vec2u(4,5),vec2u(5,6),vec2u(6,7),vec2u(7,4),vec2u(0,4),vec2u(1,5),vec2u(2,6),vec2u(3,7));
fn coord(i:u32)->vec3u{let n=cfg.limits.z;return vec3u(i%n,(i/n)%n,i/(n*n));}
fn density(i:u32)->f32{return f32(atomicLoad(&field[i]))/1000000.;}
fn gradient(i:u32)->vec3f{
 let n=cfg.limits.z;
 return vec3f(density(i-1)-density(i+1),density(i-n)-density(i+n),density(i-n*n)-density(i+n*n));
}

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=cfg.limits.x){return;}
  let a=src[id.x];
  if((a.normal.x>0&&floor(a.normal.x)!=2)||a.wall.w!=cfg.fluid.w){return;}
  let h=cfg.origin.w;
  let p=(a.p.xyz-cfg.origin.xyz)/h;
  let r=2*cfg.fluid.x/h;
  let low=max(vec3i(2),vec3i(ceil(p-r)));
  let n=i32(cfg.limits.z);
  let high=min(vec3i(n-3),vec3i(floor(p+r)));
  for(var z=low.z;z<=high.z;z++){
    for(var y=low.y;y<=high.y;y++){
      for(var x=low.x;x<=high.x;x++){
        let v=vec3f(vec3i(x,y,z));
        let delta=cfg.origin.xyz+v*h-cfg.cup.xyz;
        let q=1.-dot(p-v,p-v)/(r*r);
        if(q>0&&delta.y>=0&&delta.y<=cfg.fluid.z&&length(delta.xz)<=cfg.cup.w){
          atomicAdd(&field[u32(x+n*y+n*n*z)],u32(round(1000000.*cfg.fluid.y*q*q*q)));
        }
      }
    }
  }
}
var<workgroup> scan:array<u32,256>;
@compute @workgroup_size(256)
fn classify(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) j:u32){
  let i=id.x;
  var mask=0u;var count=0u;
  if(all(coord(i)<vec3u(cfg.limits.z-1u))){
    for(var k=0u;k<8u;k++){
      if(density(i+corner(k))<0.5){mask|=1u<<k;}
    }
    for(var k=0u;k<15u;k+=3u){
      if(table[16*mask+k]<0){break;}
      count++;
    }
  }
  scan[j]=count;
  workgroupBarrier();
  for(var stride=1u;stride<256u;stride*=2u){
    var delta=0u;
    if(j>=stride){delta=scan[j-stride];}
    workgroupBarrier();
    scan[j]+=delta;
    workgroupBarrier();
  }
  cells[i]=vec2u(mask,scan[j]-count);
  if(j==255){sums[i/256]=scan[j];}
}
@compute @workgroup_size(1)
fn prefix(){
  var total=0u;
  for(var i=0u;i<cfg.limits.w;i++){
    let value=sums[i];sums[i]=total;total+=value;
  }
  args[0]=select(0u,total*3,total<=cfg.limits.y);
  args[1]=1u;args[2]=0u;args[3]=0u;
}
@compute @workgroup_size(256)
fn emit(@builtin(global_invocation_id) id:vec3u){
  if(args[0]==0){return;}
  let i=id.x;
  let cell=cells[i];
  var index=3*(cell.y+sums[i/256]);
  for(var k=0u;k<15u;k++){
    let edge=table[cell.x*16+k];
    if(edge<0){break;}
    let pair=edges[edge];
    let a=i+corner(pair.x);let b=i+corner(pair.y);
    let t=(0.5-density(a))/(density(b)-density(a));
    let pos=mix(vec3f(coord(a)),vec3f(coord(b)),t);
    let g=mix(gradient(a),gradient(b),t);
    vertex[index]=Vertex(vec4f(cfg.origin.xyz+pos*cfg.origin.w,1),vec4f(g/max(length(g),1e-8),0));
    index++;
  }
}
