// 깊이와 두께를 한 번에 누적하고 경계 보존 필터로 자유 수면의 법선을 복원한다.
struct Point {p:vec4f, v:vec4f, normal:vec4f, wall:vec4f}
// 한 입자의 체적 d³를 보존하는 구의 반지름을 수면 스플랫 반경 0.84d로 나눈 값이다.
const dropScale=0.62035049/0.84;
const dropBit=0x80000000u;
struct Camera {view:mat4x4f, proj:mat4x4f, params:vec4f, options:vec4f, tap:vec4f, flow:vec4f}
struct Transform {matrix:mat4x4f, clip:vec4f}
struct Face { @builtin(position) loc:vec4f, @location(0) gap:f32 }
@group(0) @binding(0) var<uniform> camera:Camera;
@group(0) @binding(1) var<storage,read> points:array<Point>;
@group(0) @binding(2) var layer:texture_2d<f32>;
@group(0) @binding(3) var<storage,read> transforms:array<Transform>;
@group(0) @binding(4) var<storage,read_write> counts:array<atomic<u32>>;
@group(0) @binding(5) var<storage,read> cells:array<u32>;

@group(0) @binding(7) var<storage,read> meshCount:array<u32>;
@group(1) @binding(0) var glass:texture_depth_2d;
@group(1) @binding(1) var wallDepth:texture_depth_2d;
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
  @location(2) z:f32, @location(3) axis:vec4f,
  @location(4) @interpolate(flat) stream:u32
}
// 승인 화면에서만 독립 격자를 만들고 입자별 공분산을 한 번 계산한다.
@group(0) @binding(8) var<storage,read_write> links:array<u32>;
@group(0) @binding(9) var<storage,read_write> shapes:array<vec4f>;
@group(0) @binding(10) var<storage,read> axes:array<vec4f>;
@group(0) @binding(11) var<storage,read> streams:array<u32>;
@group(0) @binding(12) var nearest:texture_2d<u32>;
@group(0) @binding(13) var pane:texture_depth_2d;
fn jetCell(p:vec3f)->vec3i{return vec3i(floor(p/(2.*camera.params.w)));}
fn bucket(c:vec3i)->u32{
  return ((u32(c.x)*73856093u) ^ (u32(c.y)*19349663u) ^ (u32(c.z)*83492791u))&65535u;
}
fn falling(a:Point)->bool{
  return camera.flow.x>0.&&a.p.y>camera.tap.z&&a.p.y<=camera.tap.y+camera.params.w&&
    floor(a.normal.x)!=3.&&a.v.y<-.12&&length(a.p.xz-vec2f(camera.tap.x,camera.flow.w))<.012;
}
@compute @workgroup_size(64)
fn jetBin(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=u32(camera.options.x)){return;}
  let a=points[i];
  if(!falling(a)){return;}
  links[i]=atomicExchange(&counts[bucket(jetCell(a.p.xyz))],i+1u);
}
fn jetAxis(i:u32,a:Point)->vec4f{
  let sphere=vec4f(0.,1.,0.,1.);
  var sum=vec3f(0.);
  var xx=vec3f(0.);var yy=xx;var zz=xx;
  var count=0.;var speed=-a.v.y;
  let center=jetCell(a.p.xyz);
  for(var k=0;k<27;k++){
    let cell=center+vec3i(k%3,k/3%3,k/9)-vec3i(1);
    var cursor=atomicLoad(&counts[bucket(cell)]);
    while(cursor!=0u){
      let j=cursor-1u;
      cursor=links[j];
      let b=points[j];
      if(i==j||streams[i]!=streams[j]||a.wall.w!=b.wall.w||a.normal.y!=b.normal.y||any(jetCell(b.p.xyz)!=cell)){continue;}
      let d=camera.params.w;
      if(f32(max(i,j)-min(i,j))*d*d*d>.025*camera.flow.x){continue;}
      let delta=(b.p.xyz-a.p.xyz)/d;
      if(dot(delta,delta)>4.){continue;}
      count+=1.;sum+=delta;speed-=b.v.y;
      xx+=delta.x*delta;yy+=delta.y*delta;zz+=delta.z*delta;
    }
  }
  if(count==0.){return sphere;}
  let radius=sqrt(camera.flow.x*(count+1.)/(3.14159265*speed));
  let d=camera.params.w;
  let contraction=clamp((radius-.84*d)/max(.001,.008-.5*d),.08,1.);
  shapes[2u*i+1u]=vec4f(contraction,radius,count,0.);
  if(count<3.||camera.tap.w!=4.){return sphere;}
  let mean=sum/count;
  xx-=sum.x*mean;yy-=sum.y*mean;zz-=sum.z*mean;
  let total=xx.x+yy.y+zz.z;
  if(total<1e-8){return sphere;}
  var axis=vec3f(1.,0.,0.);
  if(yy.y>xx.x){axis=vec3f(0.,1.,0.);}
  if(zz.z>max(xx.x,yy.y)){axis=vec3f(0.,0.,1.);}
  var eig=0.;
  for(var k=0;k<6;k++){
    let v=mat3x3f(xx,yy,zz)*axis;
    eig=length(v);
    if(eig<1e-8){return sphere;}
    axis=v/eig;
  }
  if(eig<.58*total){return sphere;}
  return vec4f(axis,min(2.5,sqrt(2.*eig/max(1e-8,total-eig))));
}
@compute @workgroup_size(64)
fn jetShapes(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=u32(camera.options.x)){return;}
  let a=points[i];
  if(falling(a)&&streams[i]==u32(camera.flow.y)){
    shapes[2u*i+1u]=vec4f(1.,0.,0.,0.);
    shapes[2u*i]=jetAxis(i,a);
  }
}
@vertex fn particle(@builtin(vertex_index) k:u32,@builtin(instance_index) i:u32)->Vertex{
  let a=points[i];
  let q=camera.params;
  var world=a.p.xyz;
  let tap=camera.tap;
  let jet=q.z==0.&&falling(a)&&streams[i]==u32(camera.flow.y);
  if(jet){
    let c=axes[2u*i+1u].x;
    world=vec3f(tap.x+(world.x-tap.x)*c,world.y,mix(camera.flow.w,world.z,c));
  }
  let p=camera.view*vec4f(world*q.x,1.);
  let uv=array<vec2f,6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(1.,1.),vec2f(-1.,-1.),vec2f(1.,1.),vec2f(-1.,1.))[k];
  let speed=length(a.v.xyz);
  var stretch=select(1.,min(2.5,1.+.004*speed/q.w),q.z==0.&&floor(a.normal.x)==1.);
  var direction3=a.v.xyz/max(speed,.00001);
  if(q.z==0.&&a.p.y>tap.z){stretch=1.;}
  if(jet){
    let shape=axes[2u*i];
    direction3=shape.xyz;stretch=shape.w;
  }
  let axis=vec4f((camera.view*vec4f(direction3,0.)).xyz,stretch);
  let drop=q.z==0.&&floor(a.normal.x)==3.;
  let loc=clip(p+vec4f(uv*q.y*stretch*select(1.,dropScale,drop),0.,0.));
  var color=vec3f(.16,.73,.98);
  if(q.z==2.){color=mix(vec3f(.16,.41,1.),vec3f(1.,.18,.03),clamp(length(a.v.xyz)*.5,0.,1.));}
  if(q.z==3.){color=mix(vec3f(.1,.95,.31),select(vec3f(.04,.42,1.),vec3f(1.,.15,.05),a.p.w>1.),min(1.,abs(a.p.w-1.)*10.));}
  if(q.z==0){color.y=1.+a.wall.w*33.+a.normal.y;}
  if(drop){color.x=2.;}
  if(q.z==0&&meshCount[0]>0&&a.wall.w==camera.options.w&&(a.normal.x<=0||floor(a.normal.x)==2)){color.x=-1.;}
  if(a.p.z*q.x>camera.options.y){return Vertex(vec4f(2.,2.,1.,1.),uv,color,-p.z,axis,streams[i]);}
  return Vertex(loc,uv,color,-p.z,axis,streams[i]);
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
  return Vertex(select(vec4f(2.,2.,1.,1.),clip(p),n>0u),uv,color,-p.z,vec4f(0.,1.,0.,1.),0u);
}
@fragment fn gridColor(i:Vertex)->@location(0) vec4f{
  return vec4f(i.dye,1.)*throughGlass(i.loc.xy,i.loc.z);
}
struct Layer { @location(0) value:vec4f,@builtin(frag_depth) z:f32 }
struct Identity { @location(0) value:vec2u,@builtin(frag_depth) z:f32 }
@fragment fn identity(i:Vertex)->Identity{
  let layerInfo=layerAt(i);
  // 방울은 이웃 깊이를 섞지 않고 화면 좌표계의 구면 법선을 보관한다.
  if(i.dye.x==2.){return Identity(vec2u(dropBit,pack2x16snorm(vec2f(i.uv.x,-i.uv.y))),layerInfo.z);}
  return Identity(vec2u(u32(round(i.dye.y)),i.stream),layerInfo.z);
}
@fragment fn accumulate(i:Vertex)->Layer{return layerAt(i);}
fn layerAt(i:Vertex)->Layer{
  let a=i.axis.w;
  let uv=i.uv*a;
  let k=1./(a*a)-a;
  let t=dot(i.axis.xy,uv);
  let A=a+k*i.axis.z*i.axis.z;
  let B=k*t*i.axis.z;
  let C=a*dot(uv,uv)+k*t*t-1.;
  let f=B*B-A*C;
  if(f<=0.){discard;}
  let span=sqrt(f)/A;
  let radius=camera.params.y*select(1.,dropScale,i.dye.x==2.);
  let z=max(.025,i.z+(B/A-span)*radius);
  let c=clip(vec4f(0.,0.,-z,1.));
  if(camera.params.z!=0.){
    let diffuse=.62+.39*span+.22*i.uv.y;
    return Layer(vec4f(i.dye*diffuse,1.)*throughGlass(i.loc.xy,c.z/c.w),c.z/c.w);
  }
  let ray=length(vec3f((i.loc.xy/vec2f(textureDimensions(glass))*2.-1.)/vec2f(camera.proj[0].x,camera.proj[1].y),1.));
  let opaqueZ=textureLoad(wallDepth,vec2i(i.loc.xy),0);
  let wall=.025*90./(90.-opaqueZ*(90.-.025));
  let h=.4*max(0.,min(wall-z,2.*span*radius))*ray/camera.params.x;
  return Layer(vec4f(h,i.dye.y,1.,select(1./z,0.,i.dye.x<0.)),c.z/c.w);
}
@vertex fn screen(@builtin(vertex_index) k:u32)->@builtin(position) vec4f{
  return vec4f(array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.))[k],0.,1.);
}
@group(0) @binding(6) var original:texture_2d<f32>;
override direction:u32=0;
@fragment fn blur(@builtin(position) coord:vec4f)->@location(0) vec4f{
  let p=vec2i(coord.xy);
  let centerLayer=textureLoad(original,p,0);
  let id=textureLoad(nearest,p,0).xy;
  let wall=textureLoad(pane,p,0);
  let raw=centerLayer.a;
  if(raw<=0.){return vec4f(0.);}
  if(id.x==dropBit){return vec4f(centerLayer.x,unpack2x16snorm(id.y),raw);}
  let input=textureLoad(layer,p,0);
  let dir=select(vec2i(1,0),vec2i(0,1),direction%2u==1u);
  let sigma=clamp(.5*camera.params.y*camera.proj[1].y*f32(textureDimensions(layer).y)*raw,1.,3.);
  var sum=vec2f(input.x,1./input.a);
  var total=1.;
  for(var side=-1;side<=1;side+=2){
    for(var j=1;j<=6;j++){
      if(f32(j)>ceil(2.*sigma)){break;}
      let q=p+dir*(side*j);
      let neighbor=textureLoad(original,q,0);
      if(any(textureLoad(nearest,q,0).xy!=id)){break;}
      let other=textureLoad(pane,q,0);
      if((wall<1.)!=(other<1.)){break;}
      let inv=neighbor.a;
      if(inv<=0.){break;}
      let delta=(1./inv-1./raw)*.84/camera.params.y;
      if(abs(delta)>2.){break;}
      let u=f32(j)/sigma;
      let w=exp(-.5*(u*u+delta*delta));
      let t=textureLoad(layer,q,0);
      sum+=w*vec2f(t.x,1./max(t.a,1e-7));total+=w;
    }
  }
  return vec4f(select(input.x,sum.x/total,direction<2u),0.,0.,total/sum.y);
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
  let perPixel=2.*z/(camera.proj[1].y*f32(textureDimensions(layer).y));
  let ex=vec2i(1,0);
  let ey=vec2i(0,1);
  let a=vec2f(depth(p+ex,z),depth(p+ey,z))-z;
  let b=z-vec2f(depth(p-ex,z),depth(p-ey,z));
  var n=normalize(vec3f(select(a,b,abs(b)<abs(a))/perPixel,1.));
  if(any(data.yz!=vec2f(0.))){n=vec3f(data.yz,sqrt(max(0.,1.-dot(data.yz,data.yz))));}
  let shine=pow(max(dot(n,normalize(vec3f(-.48,-.56,1.))),0.),24.);
  let trans=exp(-vec3f(3.,1.,.5)*data.x);
  let fresnel=.02037+.97963*pow(1.-n.z,5.);
  let sky=mix(vec3f(.1,.31,.52),vec3f(.88,.98,1.),.5-.5*n.y);
  let projected=clip(vec4f(0.,0.,-z,1.));
  let strip=pow(max(0.,1.-abs(n.x+.23)),12.)*.42+pow(max(0.,1.-abs(n.x-.37)),18.)*.24;
  let alpha=clamp(.18+fresnel+(1.-fresnel)*(1.-trans.r)+shine*.65+strip,0.,1.)*throughGlass(coord.xy,projected.z/projected.w);
  let bent=refract(vec3f(0.,0.,-1.),n,1./1.333);
  let environment=mix(vec3f(.06,.47,.72),vec3f(.10,.81,.98),.5-.5*bent.y);
  let rgb=mix(environment*(.8+.2*n.z),sky,fresnel)+vec3f(shine+strip);
  return vec4f(min(vec3f(1.),rgb)*alpha,alpha);
}
@vertex fn surfaceVertex(@location(0) position:vec3f)->Face{
  let v=camera.view*vec4f(position*camera.params.x,1.);
  return Face(clip(v),-v.z);
}
@fragment fn surfaceDepth(i:Face)->@location(0) vec4f{
  return vec4f(0.,0.,0.,1./i.gap);
}
