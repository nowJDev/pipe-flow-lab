// 승인 직전 분할·병합 후보의 누적 슬롯, 계보와 질량 중심을 독립 계산한다.
struct Record {
  point:vec3f, id:u32,
  speed:vec3f, link:u32,
  slot:u32, index:u32, revision:u32, units:u32
}
@group(0) @binding(0) var<storage,read> src:array<Record>;
@group(0) @binding(1) var<storage,read_write> dst:array<Record>;

@compute @workgroup_size(64)
fn split(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x/8u;
  if(i>=arrayLength(&src)){return;}
  let p=src[i];
  let j=gid.x%8u;
  let slot=src[0].slot+i*8u;
  if(slot+8u>p.index||slot!=p.slot||p.link+7u<p.link||p.units!=8u){return;}
  let delta=select(vec3f(-0.00125),vec3f(0.00125),(vec3u(j)&vec3u(1,2,4))!=vec3u(0));
  dst[gid.x]=Record(p.point+delta,p.link+j,p.speed,p.id,slot+j,j+1u,p.revision,p.units/8u);
}

@compute @workgroup_size(64)
fn merge(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&dst)){return;}
  let first=src[8u*i];
  var point=vec3f();
  var speed=vec3f();
  var mask=0u;
  let slot=src[0].slot+i;
  for(var k=0u;k<8u;k++){
    let child=src[8u*i+k];
    if(child.link!=first.link||child.units!=1u||child.slot!=slot||
       child.index<1u||child.index>8u||child.revision!=first.revision){return;}
    mask|=1u<<(child.index-1u);
    point+=child.point;
    speed+=child.speed;
  }
  if(mask!=255u){return;}
  dst[i]=Record(point*.125,first.link,speed*.125,0u,slot,0u,first.revision,8u);
}
