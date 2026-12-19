// 깊이와 두께를 한 번에 누적하고 경계 보존 필터로 자유 수면의 법선을 복원한다.
struct Point {p:vec4f, v:vec4f, normal:vec4f, wall:vec4f}
struct Camera {view:mat4x4f, proj:mat4x4f, params:vec4f, options:vec4f}
struct Transform {matrix:mat4x4f, clip:vec4f}
struct Face { @builtin(position) loc:vec4f, @location(0) gap:f32 }
@group(0) @binding(0) var<uniform> camera:Camera;
@group(0) @binding(1) var<storage,read> points:array<Point>;
@group(0) @binding(2) var layer:texture_2d<f32>;
@group(0) @binding(3) var<storage,read> transforms:array<Transform>;
@group(0) @binding(4) var<storage,read_write> counts:array<atomic<u32>>;
@group(0) @binding(5) var<storage,read> cells:array<u32>;

@group(1) @binding(0) var glass:texture_depth_2d;
fn throughGlass(pixel:vec2f,z:f32)->f32{
  let wall=textureLoad(glass,vec2i(pixel),0);
  return select(1.,camera.options.z,z>wall);
}

fn clip(p:vec4f)->vec4f{
  let c=camera.proj*p;
  return vec4f(c.xy,.5*(c.z+c.w),c.w);
}
@vertex fn opaque(@location(0) pos:vec3f,@builtin(instance_index) i:u32)->Face{
  let item=transforms[i];
  let world=item.matrix*vec4f(pos,1.);
  return Face(clip(camera.view*world),item.clip.x-world.z);
}
@fragment fn mask(i:Face){if(i.gap<0.){discard;}}
struct Vertex {
  @builtin(position) loc:vec4f,
  @location(0) uv:vec2f,
  @location(1) dye:vec3f,
  @location(2) z:f32
}
@vertex fn particle(@builtin(vertex_index) k:u32,@builtin(instance_index) i:u32)->Vertex{
  let a=points[i];
  let q=camera.params;
  let p=camera.view*vec4f(a.p.xyz*q.x,1.);
  let uv=array<vec2f,6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(1.,1.),vec2f(-1.,-1.),vec2f(1.,1.),vec2f(-1.,1.))[k];
  let loc=clip(p+vec4f(uv*q.y,0.,0.));
  var color=vec3f(.16,.73,.98);
  if(q.z==2.){color=mix(vec3f(.16,.41,1.),vec3f(1.,.18,.03),clamp(length(a.v.xyz)*.5,0.,1.));}
  if(q.z==3.){color=mix(vec3f(.1,.95,.31),select(vec3f(.04,.42,1.),vec3f(1.,.15,.05),a.p.w>1.),min(1.,abs(a.p.w-1.)*10.));}
  if(a.p.z*q.x>camera.options.y){return Vertex(vec4f(2.,2.,1.,1.),uv,color,-p.z);}
  return Vertex(loc,uv,color,-p.z);
}
// CPU 격자 모드처럼 z=0 평면에서 두 입자 간격 폭의 셀별 입자 수를 센다.
@compute @workgroup_size(64)
fn gridCount(@builtin(global_invocation_id) tid:vec3u){
  if(tid.x>=u32(camera.options.x)){return;}
  let p=points[tid.x].p.xyz;
  let d=camera.params.w;
  if(abs(p.z)>d){return;}
  let c=vec2i(floor(p.xy/(2.*d)))+vec2i(128,0);
  if(all(c>=vec2i(0))&&all(c<vec2i(256))){atomicAdd(&counts[u32(c.x+256*c.y)],1u);}
}
@vertex fn gridCell(@builtin(vertex_index) k:u32,@builtin(instance_index) i:u32)->Vertex{
  let n=cells[i];
  let uv=array<vec2f,6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(1.,1.),vec2f(-1.,-1.),vec2f(1.,1.),vec2f(-1.,1.))[k];
  let color=mix(vec3f(.13,.4,.96),vec3f(.95,.25,.07),min(1.,f32(n)*.1));
  let xy=vec2f(f32(i%256u)-128.,f32(i/256u))+.5+uv*.47;
  let p=camera.view*vec4f(xy*2.*camera.params.w*camera.params.x,0.,1.);
  return Vertex(select(vec4f(2.,2.,1.,1.),clip(p),n>0u),uv,color,-p.z);
}
@fragment fn gridColor(i:Vertex)->@location(0) vec4f{
  return vec4f(i.dye,1.)*throughGlass(i.loc.xy,i.loc.z);
}
struct Layer { @location(0) value:vec4f,@builtin(frag_depth) z:f32 }
@fragment fn accumulate(i:Vertex)->Layer{
  let f=1.-dot(i.uv,i.uv);
  if(f<=0.){discard;}
  let span=sqrt(f);
  let z=max(.025,i.z-span*camera.params.y);
  let c=clip(vec4f(0.,0.,-z,1.));
  if(camera.params.z!=0.){
    let diffuse=.62+.39*span+.22*i.uv.y;
    return Layer(vec4f(i.dye*diffuse,1.)*throughGlass(i.loc.xy,c.z/c.w),c.z/c.w);
  }
  return Layer(vec4f(span,0.,0.,1./z),c.z/c.w);
}
@vertex fn screen(@builtin(vertex_index) k:u32)->@builtin(position) vec4f{
  return vec4f(array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.))[k],0.,1.);
}
fn depth(p:vec2i,z:f32)->f32{
  let inv=textureLoad(layer,p,0).a;
  return select(z,1./max(inv,1e-7),inv>0.);
}
@fragment fn water(@builtin(position) coord:vec4f)->@location(0) vec4f{
  let p=vec2i(coord.xy);
  let data=textureLoad(layer,p,0);
  if(data.a<=0.){discard;}
  let z=1./data.a;
  let r=camera.params.y;
  var slope=vec2f(0.);
  var weight=vec2f(0.);
  let perPixel=2.*z/(camera.proj[1].y*f32(textureDimensions(layer).y));
  let stride=i32(clamp(round(.4*r/perPixel),1.,5.));
  for(var j=-3;j<=3;j++){
    for(var k=-3;k<=3;k++){
      let offset=vec2i(j,k)*stride;
      let uv=vec2f(offset);
      let delta=depth(p+offset,z)-z;
      let w=exp(-dot(uv,uv)*.18/f32(stride*stride)-delta*delta/(2.*r*r));
      slope+=w*uv*delta;
      weight+=w*uv*uv;
    }
  }
  let n=normalize(vec3f(slope/(max(weight,vec2f(.001))*perPixel),1.));
  let shine=pow(max(dot(n,normalize(vec3f(-.48,-.56,1.))),0.),24.);
  let tint=mix(vec3f(.15,.78,.97),vec3f(.03,.38,.8),1.-exp(-data.x*.09));
  let projected=clip(vec4f(0.,0.,-z,1.));
  let alpha=(.6+.35*(1.-exp(-data.x*.18)))*throughGlass(coord.xy,projected.z/projected.w);
  let rgb=tint*(.7+.3*n.z-.15*n.y)+vec3f(.65*shine+.2*pow(1.-n.z,2.));
  return vec4f(min(vec3f(1.),rgb)*alpha,alpha);
}
