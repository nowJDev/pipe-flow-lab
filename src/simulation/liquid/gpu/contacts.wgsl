// 두 용기의 부호 거리와 저장 구역을 조회해 GPU에서 직접 입자 제약과 재고를 적분한다.
struct Point {p:vec4f, v:vec4f, normal:vec4f, wall:vec4f}
struct Cup {
  pivot:vec4f, q:vec4f, low:vec4f, size:vec4f, speed:vec4f, spin:vec4f,
  lastPivot:vec4f, lastQ:vec4f
}
struct Config {fluid:vec4f, tap:vec4f, cups:array<Cup,2>}
@group(0) @binding(0) var<storage,read> src:array<Point>;
@group(0) @binding(1) var<storage,read_write> dst:array<Point>;
@group(0) @binding(2) var<storage,read_write> offsets:array<atomic<u32>>;
@group(0) @binding(3) var<storage,read_write> order:array<u32>;
@group(0) @binding(4) var<storage,read_write> info:array<vec2f>;
@group(0) @binding(5) var<storage,read_write> stats:array<atomic<u32>>;
@group(0) @binding(6) var<uniform> cfg:Config;
@group(0) @binding(7) var cupA:texture_3d<f32>;
@group(0) @binding(8) var cupB:texture_3d<f32>;
@group(0) @binding(9) var linearField:sampler;
struct Port {center:vec4f, normal:vec4f}
@group(0) @binding(10) var<storage,read> ports:array<Port>;
@group(0) @binding(11) var<storage,read_write> oldPosition:array<vec4f>;

fn turn(q:vec4f,v:vec3f)->vec3f{return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
// 축대칭 유리컵의 옆벽과 바닥 원판에 CPU wallDistance와 같은 단면 거리를 적용한다.
fn axialDistance(gap:vec2f)->f32{
  return min(max(gap.x,gap.y),0.)+length(max(gap,vec2f(0.)));
}
fn field(k:u32,p:vec3f)->vec2f{
  let c=cfg.cups[k];
  let r=turn(vec4f(-c.q.xyz,c.q.w),p-c.pivot.xyz);
  if(c.size.x==1.&&c.low.x>0.){
    let radial=length(r.xz)-c.low.x;
    let side=axialDistance(vec2f(abs(radial-.001)-.001,max(r.y-c.low.y,-r.y)));
    let base=axialDistance(vec2f(radial-.002,max(r.y,-c.low.z-r.y)));
    let inside=radial<=0.&&r.y>=0.&&r.y<=c.low.y;
    return vec2f(min(side,base),select(0.,1.,inside));
  }
  let uv=((r-c.low.xyz)/c.low.w+.5)/c.size.xyz;
  if(any(uv<vec3f(0.))||any(uv>vec3f(1.))){return vec2f(1.,0.);}
  if(k==0u){return textureSampleLevel(cupA,linearField,uv,0.).xy;}
  return textureSampleLevel(cupB,linearField,uv,0.).xy;
}
// guide.js와 같은 단방향 원뿔·관 접촉이다. 직전 위치가 외부면 가두지 않는다.
fn guideHit(p:vec3f,old:vec3f)->vec4f{
  let guide=ports[0];
  let q=p-guide.center.xyz;
  let last=old-guide.center.xyz;
  let top=guide.center.w;
  let neck=guide.normal.x;
  let height=guide.normal.y;
  let stem=guide.normal.z;
  let radius=length(q.xz);
  if(q.y<0.||q.y>height||radius==0.||radius>top||last.y<0.){return vec4f(0.,0.,0.,1.);}
  let slope=(top-neck)/(height-stem);
  if(length(last.xz)>min(top,neck+max(0.,last.y-stem)*slope)+1e-6){return vec4f(0.,0.,0.,1.);}
  let k=select(0.,slope,q.y>stem);
  let gap=neck+max(0.,q.y-stem)*slope-radius;
  return vec4f(-q.x/radius,k,-q.z/radius,gap)*inverseSqrt(1.+k*k);
}
fn guideFriction(p:vec3f,v:vec3f)->vec3f{
  let guide=ports[0];
  let q=p-guide.center.xyz;
  let h=guide.normal.y;
  let stem=guide.normal.z;
  if(q.y<0.||q.y>h){return v;}
  let slope=(guide.center.w-guide.normal.x)/(h-stem);
  let top=guide.normal.x+max(0.,q.y-stem)*slope;
  let d=length(q.xz);
  if(d==0.||d>top||d<abs(top-1.4*cfg.fluid.y)){return v;}
  let k=select(0.,slope,q.y>stem);
  let n=vec3f(-q.x/d,k,-q.z/d);
  return v-(1.-exp(-interval()/.03))*(v-n*dot(v,n)/(1.+k*k));
}
fn projected(input:Point)->Point{
  var a=input;
  var p=a.p.xyz;
  let d=cfg.fluid.y;
  let r=d*.5;
  p=clamp(p,vec3f(-.28+r,r,-.18+r),vec3f(.28-r,10.,.18-r));
  var near=p.y;
  var n=vec3f(0.,1.,0.);
  var vel=vec3f(0.);
  if(cfg.cups[0].spin.w>0.){
    let hit=guideHit(p,a.v.xyz);
    if(hit.w<r){
      near=hit.w;
      n=hit.xyz;
      p+=n*(r-near);
    }
  }
  for(var k=0u;k<2u;k++){
    let c=cfg.cups[k];
    let f=field(k,p).x;
    if(f>=1.4*d||f>near){continue;}
    let e=vec2f(.5*c.low.w,0.);
    let g=vec3f(field(k,p+e.xyy).x-field(k,p-e.xyy).x,
      field(k,p+e.yxy).x-field(k,p-e.yxy).x,field(k,p+e.yyx).x-field(k,p-e.yyx).x);
    if(length(g)<1e-7||f< -c.low.w*.5){
      atomicStore(&stats[10],2u);
      continue;
    }
    n=normalize(g);
    p+=n*max(r-f,0.);
    near=f;
    vel=c.speed.xyz+cross(c.spin.xyz,p-c.pivot.xyz);
  }
  let f=clamp((1.4-near/d)/.9,0.,1.);
  a.p=vec4f(p,a.p.w);
  a.normal=vec4f(n,.205*f*f);
  a.wall=vec4f(vel,a.wall.w);
  return a;
}

@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) tid:vec3u,@builtin(num_workgroups) groups:vec3u){
  let i=tid.x;
  // 같은 디스패치에서 다음 격자를 초기화한다. 빈 입자 레인도 참여한다.
  if(cfg.tap.w>0.){
    for(var k=i;k<arrayLength(&offsets);k+=groups.x*64u){atomicStore(&offsets[k],0u);}
  }
  if(i>=particleCount()){return;}
  oldPosition[i]=vec4f(src[i].p.xyz,src[i].normal.z);
  let dt=interval();
  var a=src[i];
  a.p=vec4f(a.p.xyz+dt*(a.v.xyz-vec3f(0.,cfg.tap.z*dt,0.)),1.);
  a.v=vec4f(src[i].p.xyz,a.v.w);
  let next=projected(a);
  dst[i]=next;
  // 묶음 경계에서는 항상 새 목록을 만든다. 예측이 끝나기 전에 한 레인이라도
  // 기준 위치에서 멀어지면 모든 행을 새 위치로 재구축한다.
  if(cfg.tap.w>0.&&word(79u)!=0u&&word(38u)==0u&&i<word(84u)){
    let idx=2u*arrayLength(&src)+4u*i;
    let base=vec3f(bitcast<f32>(order[idx]),bitcast<f32>(order[idx+1u]),bitcast<f32>(order[idx+2u]));
    if(!(distance(next.p.xyz,base)<.199*cfg.fluid.y)){put(38u,1u);}
  }
}

fn listed()->bool{return cfg.tap.w==1.||cfg.tap.w==3.;}
fn cell(x:vec3f)->vec3i{return vec3i(floor(x/(select(2.,2.401,listed())*cfg.fluid.y)));}
fn hash(c:vec3i)->u32 {
  let h=vec3u(c)*vec3u(73856093u,19349663u,83492791u);
  return (h.x^h.y^h.z)%(arrayLength(&offsets)-1u);
}
@compute @workgroup_size(64)
fn countCells(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(!refresh()||i>=particleCount()){return;}
  let h=hash(cell(src[i].p.xyz));
  // 한 번만 구축할 때는 입자마다 이전 머리를 저장한다. 0은 빈 목록이다.
  if(listed()&&word(76u)!=0u){order[i]=atomicExchange(&offsets[h],i+1u);}
  else{atomicAdd(&offsets[h],1u);}
}
// 연속 구간의 국소 합을 병렬로 만들고 구간별 오프셋으로 누적합을 완성한다.
var<workgroup> skipGrid:u32;
var<workgroup> partial:array<u32,256>;
@compute @workgroup_size(256)
fn scan(@builtin(local_invocation_index) lane:u32){
  if(lane==0u){skipGrid=select(1u,0u,refresh());}
  if(workgroupUniformLoad(&skipGrid)!=0u){return;}
  let length=arrayLength(&offsets);
  let span=(length+255u)/256u;
  let start=lane*span;
  let end=min(start+span,length);
  var total=0u;
  for(var k=start;k<end;k++){total+=atomicLoad(&offsets[k]);}
  partial[lane]=total;
  workgroupBarrier();
  for(var j=1u;j<256u;j*=2u){
    var extra=0u;
    if(lane>=j){extra=partial[lane-j];}
    workgroupBarrier();
    partial[lane]+=extra;
    workgroupBarrier();
  }
  var base=partial[lane]-total;
  for(var k=start;k<end;k++){
    base+=atomicLoad(&offsets[k]);
    atomicStore(&offsets[k],base);
  }
}
@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) tid:vec3u){
  if(!refresh()){return;}
  let i=tid.x;
  if(i>=particleCount()){return;}
  let index=atomicSub(&offsets[hash(cell(src[i].p.xyz))],1u)-1u;
  order[index]=i;
}

// 누적합으로 분리한 각 해시 구간 안에서 원래 입자 ID 순서를 복구한다.
@compute @workgroup_size(64)
fn sortCells(@builtin(global_invocation_id) tid:vec3u){
  let h=tid.x;
  if(h+1u>=arrayLength(&offsets)||!refresh()){return;}
  let first=atomicLoad(&offsets[h]);
  let end=atomicLoad(&offsets[h+1u]);
  for(var i=first+1u;i<end;i++){
    var j=i;
    let id=order[i];
    while(j>first&&order[j-1u]>id){
      order[j]=order[j-1u];j--;
    }
    order[j]=id;
  }
}

// 한 버퍼에 셀 순서, 행 길이, 기준 위치, 이웃 인덱스를 배치한다.
fn location(i:u32,k:u32)->u32{
  let n=arrayLength(&src);
  return 6u*n+select(k*n+i,i*96u+k,cfg.tap.w==3.);
}
@compute @workgroup_size(64)
fn candidates(@builtin(global_invocation_id) tid:vec3u){
  if(!refresh()){
    // 새 입자만 생긴 경우 기존 행의 기준점을 움직이지 않는다.
    let i=tid.x;
    if(word(92u)==0u||word(26u)==0u||i>=particleCount()||settled()||word(37u)!=0u){return;}
    let n=arrayLength(&src);
    let before=word(84u);
    var p=src[i].p.xyz;
    var count=0u;
    var first=0u;
    if(i<before){
      let k=2u*n+4u*i;
      p=vec3f(bitcast<f32>(order[k]),bitcast<f32>(order[k+1u]),bitcast<f32>(order[k+2u]));
      count=order[n+i];first=before;
    }else{
      for(var axis=0u;axis<3u;axis++){order[2u*n+4u*i+axis]=bitcast<u32>(p[axis]);}
    }
    for(var j=first;j<particleCount();j++){
      if(j==i){continue;}
      var q=src[j].p.xyz;
      if(j<before){
        let k=2u*n+4u*j;
        q=vec3f(bitcast<f32>(order[k]),bitcast<f32>(order[k+1u]),bitcast<f32>(order[k+2u]));
      }
      if(distance(p,q)>2.4001*cfg.fluid.y){continue;}
      if(count>=96u){put(10u,6u);return;}
      order[location(i,count)]=j;count++;
    }
    order[n+i]=count;
    return;
  }
  let i=tid.x;
  if(i>=particleCount()){return;}
  let n=arrayLength(&src);
  let p=src[i].p.xyz;
  let c=cell(p);
  let linked=word(76u)!=0u;
  if(linked&&i==0u){put(39u,1u);}
  var count=0u;
  let pitch=2.401*cfg.fluid.y;
  let reach=2.4001*cfg.fluid.y;
  for(var k=0;k<27;k++){
    let key=c+vec3i(k%3,k/3%3,k/9)-vec3i(1);
    // 구와 셀 상자의 최근접 거리만으로 불가능한 셀을 먼저 뺀다.
    let gap=max(abs(p-(vec3f(key)+.5)*pitch)-.5*pitch,vec3f(0.));
    if(dot(gap,gap)>pitch*pitch){continue;}
    let h=hash(key);
    var cursor=atomicLoad(&offsets[h]);
    var end=0u;
    if(!linked){end=atomicLoad(&offsets[h+1u]);}
    while(cursor!=end){
      var j=0u;
      if(linked){j=cursor-1u;cursor=order[j];}
      else{j=order[cursor];cursor++;}
      let b=src[j].p.xyz;
      let delta=p-b;
      if(j==i||dot(delta,delta)>reach*reach||any(cell(b)!=key)){continue;}
      if(count>=96u){put(10u,6u);break;}
      order[location(i,count)]=j;
      count++;
    }
  }
  order[n+i]=count;
  atomicMax(&stats[98],count);
  for(var k=0u;k<3u;k++){order[2u*n+4u*i+k]=bitcast<u32>(p[k]);}
}
fn blocked(a:Point,b:Point)->bool{
  if(a.normal.w==0.||b.normal.w==0.||dot(a.normal.xyz,b.normal.xyz)>.25){return false;}
  let p=(a.p.xyz+b.p.xyz)*.5;
  return field(0u,p).x<=0.||field(1u,p).x<=0.;
}
fn visit(i:u32,mode:u32)->vec4f{
  let a=src[i];
  let c=cell(a.p.xyz);
  var rho=.193939394+a.normal.w;
  var diag=0.;
  var grad=-2.*a.normal.w*a.normal.xyz;
  var shift=vec3f(0.);
  var neighbors=0.;
  var lambda=0.;
  if(mode==1u){lambda=info[i].x;shift=grad*lambda;}
  let useList=listed();
  for(var k=0;k<select(27,1,useList);k++){
    let key=c+vec3i(k%3,k/3%3,k/9)-vec3i(1);
    var first=0u;
    var end=0u;
    if(useList){end=order[arrayLength(&src)+i];}
    else{
      let h=hash(key);
      first=atomicLoad(&offsets[h]);end=atomicLoad(&offsets[h+1u]);
    }
    for(var index=first;index<end;index++){
      var j=0u;
      var slot=0u;
      var prior=0u;
      if(useList){
        slot=location(i,index);
        prior=order[slot];
        if(mode!=0u&&(prior&inactiveBit)!=0u){continue;}
        j=prior&(~inactiveBit);
      }else{j=order[index];}
      let b=src[j];
      if(!useList&&(j==i||any(cell(b.p.xyz)!=key))){continue;}
      let dp=(a.p.xyz-b.p.xyz)/cfg.fluid.y;
      let r2=dot(dp,dp);
      // 각 밀도 계산에서 같은 행의 마스크를 새로 만든다. 직후 보정과 최종
      // 점성 단계는 위치와 벽 법선이 동일하므로 거리·차폐 판정을 공유한다.
      if(!useList||mode==0u||inactiveBit==0u){
        let skip=r2>=4.||blocked(a,b);
        if(useList&&inactiveBit!=0u){
          let marked=select(j,j|inactiveBit,skip);
          if(marked!=prior){order[slot]=marked;}
        }
        if(skip){continue;}
      }
      if(mode!=1u){
        let q=1.-r2*.25;
        let w=.193939394*q*q*q;
        if(mode==2u){neighbors+=1.;shift+=cfg.fluid.w*w*(b.v.xyz-a.v.xyz);continue;}
        rho+=w;
      }
      let r=sqrt(max(r2,1e-10));
      let g=dp*(-.44762328*(1.-.5*r)*(1.-.5*r)/r);
      if(mode==0u){grad+=g;diag+=dot(g,g);}
      if(mode==1u){shift+=(lambda+info[j].x)*g;}
    }
  }
  if(mode==0u){return vec4f(-max(0.,rho-1.)/(diag+dot(grad,grad)+.03),rho,0.,0.);}
  return vec4f(shift,neighbors);
}
@compute @workgroup_size(64)
fn density(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i<particleCount()&&!settled()){
    let excess=storeDensity(i,visit(i,0u).xy);
    if(cfg.tap.w>0.){atomicMax(&stats[36],excess);}
  }
}
fn storeDensity(i:u32,data:vec2f)->u32{
  info[i]=data;
  let excess=bitcast<u32>(max(0.,data.y-1.));
  if(cfg.tap.w>0.){
    if(!(abs(data.x)<1e10&&data.y>=0.&&data.y<100.)){put(10u,1u);}
    if(word(93u)!=0u){
      let group=select(select(0u,1u,src[i].normal.w>0.),2u,i>=word(84u));
      let packed=(min(65535u,u32(max(0.,data.y-1.)*1e6))<<16u)|(65535u-i);
      atomicMax(&stats[94u+group],packed);
    }
  }
  return excess;
}
@compute @workgroup_size(64)
fn correct(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=particleCount()){return;}
  if(settled()){dst[i]=src[i];return;}
  let shift=storeCorrection(i,visit(i,1u).xyz);
  if(cfg.tap.w>0.){atomicMax(&stats[35],shift);}
  else{atomicMax(&stats[15],shift);}
}
fn storeCorrection(i:u32,dx:vec3f)->u32{
  var a=src[i];
  a.p=vec4f(a.p.xyz+dx*cfg.fluid.y*min(.72,.23/max(length(dx),1e-8)),info[i].y);
  let next=projected(a);
  let shift=bitcast<u32>(distance(src[i].p.xyz,next.p.xyz)/cfg.fluid.y);
  if(listed()){displacement(i,next.p.xyz);}
  dst[i]=next;
  return shift;
}
@compute @workgroup_size(64)
fn velocity(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=particleCount()){return;}
  var a=src[i];
  a.p.w=info[i].y;
  a.v=vec4f((a.p.xyz-a.v.xyz)/interval(),a.v.w);
  dst[i]=a;
}

fn zone(k:u32,q:vec3f)->u32{
  let c=cfg.cups[k];
  if(c.size.x==1.&&c.low.x>0.){return 0u;}
  let voxel=vec3i(round((q-c.low.xyz)/c.low.w));
  if(any(voxel<vec3i(0))||any(voxel>=vec3i(c.size.xyz))){return 0u;}
  var v=0.;
  if(k==0u){v=textureLoad(cupA,voxel,0).y;}
  else{v=textureLoad(cupB,voxel,0).y;}
  return u32(max(0.,round((v-1.)*256.)));
}
// 실제 유한 단면과 방향 판정은 CPU 경로와 동일한 코드를 사용한다.
fn account(i:u32,k:u32,p:vec3f,inside:bool){
  let c=cfg.cups[k];
  let q=turn(vec4f(-c.q.xyz,c.q.w),p-c.pivot.xyz);
  if(inside){
    let z=zone(k,q);
    if(z>0u){atomicAdd(&stats[1040u+k*32u+z-1u],1u);}
  }
  let before=turn(vec4f(-c.lastQ.xyz,c.lastQ.w),oldPosition[i].xyz-c.lastPivot.xyz);
  for(var j=u32(c.pivot.w);j<u32(c.size.w);j++){
    let port=ports[j];
    let delta=q-port.center.xyz;
    let pad=distance(before,q)+cfg.fluid.y*.3;
    if(abs(dot(delta,port.normal.xyz))>pad||length(delta)>port.center.w+pad){continue;}
    let slot=atomicAdd(&stats[14],1u);
    if(slot<1024u){
      let a=1104u+slot*8u;
      atomicStore(&stats[a],i);atomicStore(&stats[a+1u],k);
      for(var axis=0u;axis<3u;axis++){
        atomicStore(&stats[a+2u+axis],bitcast<u32>(before[axis]*1000.));
        atomicStore(&stats[a+5u+axis],bitcast<u32>(q[axis]*1000.));
      }
    }
    break;
  }
}
@compute @workgroup_size(64)
fn finish(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=particleCount()){return;}
  var a=src[i];
  let near=visit(i,2u);
  var v=a.v.xyz+near.xyz;
  if(a.normal.w>.19){v-=min(0.,dot(a.normal.xyz,v-a.wall.xyz))*a.normal.xyz;}
  let p=a.p.xyz;
  if(cfg.cups[0].spin.w>0.){v=guideFriction(p,v);}
  // 작은 슬롯이 우선이며 원인 비트와 슬롯을 한 번에 기록한다.
  let fault=select(1u,0u,length(v)<100.)|select(2u,0u,length(p)<10.)|select(4u,0u,a.p.w<100.);
  if(fault!=0u){
    atomicMax(&stats[select(9296u,101u,cfg.tap.w>0.)],((0xffffffu-i)<<4u)|fault);
    atomicStore(&stats[10],1u);
  }
  atomicMax(&stats[8],bitcast<u32>(length(v)));
  atomicMax(&stats[9],bitcast<u32>(max(0.,a.p.w-1.)));
  let old=u32(a.wall.w);
  // 기본 용기 둘은 세부 구역과 유한 단면이 없다. 내부 판정은 유지한다.
  let basic=cfg.tap.w>0.&&word(77u)!=0u;
  var place=select(0u,3u,p.y<=.006);
  for(var k=0u;k<2u;k++){
    let inside=field(k,p).y>select(.55,.45,old==k+1u);
    if(inside){place=k+1u;}
    if(!basic){account(i,k,p,inside);}
  }
  atomicAdd(&stats[place],1u);
  if(place==0u&&cfg.cups[0].spin.w>0.){
    let base=select(9297u,123u,cfg.tap.w>0.);
    let g=ports[0];
    let q=p-g.center.xyz;
    let r=length(q.xz);
    let neck=g.normal.x;
    let limit=neck+max(0.,q.y-g.normal.z)*(g.center.w-neck)/(g.normal.y-g.normal.z);
    if(q.y>=0.&&q.y<=g.normal.y&&r<=limit){
      atomicAdd(&stats[base],1u);
      if(q.y+.05*v.y-.00125*cfg.tap.z<=0.){atomicAdd(&stats[base+1u],1u);}
    }else if(q.y<0.||r>g.center.w){atomicAdd(&stats[base+2u],1u);}
  }
  if(old!=place){
    if(old==1u||old==2u){
      atomicAdd(&stats[3u+old],1u);
      a.v.w=f32(old);
    }
    if(place==1u||place==2u){
      atomicAdd(&stats[5u+place],1u);
      if(place==2u&&a.v.w==1.){atomicAdd(&stats[11],1u);}
      if(place==1u&&a.v.w==2.){atomicAdd(&stats[12],1u);}
      a.v.w=0.;
    }
  }
  let history=u32(oldPosition[i].w);
  let prev=history&3u;
  var joined=near.w>0.;
  if(!joined&&i>0u&&(history&1048576u)!=0u){
    let b=src[i-1u];
    joined=distance(p,b.p.xyz)<=3.*cfg.fluid.y&&!blocked(a,b);
  }
  let jet=v.y< -.12&&((history&524288u)!=0u||a.v.w>0.)&&joined;
  let drop=near.w<=2.||prev==3u;
  let kind=select(select(select(2u,3u,drop),1u,jet),2u,near.w>=8.);
  let age=select(0u,(history>>4u)&32767u,((history>>2u)&3u)==kind);
  let elapsed=age+u32(round(interval()*1e6));
  let keep=prev>0u&&prev!=kind&&elapsed<20000u&&!(prev==1u&&!jet);
  let value=select(kind,prev,keep);
  a.normal.x=f32(value);
  a.normal.z=f32((history&1572864u)|value|(kind<<2u)|(select(0u,elapsed,keep)<<4u));
  a.normal.y=0.;
  if(!basic&&(place==1u||place==2u)){
    let c=cfg.cups[place-1u];
    a.normal.y=f32(zone(place-1u,turn(vec4f(-c.q.xyz,c.q.w),p-c.pivot.xyz)));
  }
  a.wall.w=f32(place);
  a.v=vec4f(v,a.v.w);
  dst[i]=a;
  // 급수구 충돌 검사용 국소 표본만 호스트로 보낸다.
  if(distance(p,vec3f(cfg.tap.x,cfg.tap.y-.006,cfg.cups[0].speed.w))<.009+cfg.fluid.y){
    let slot=atomicAdd(&stats[13],1u);
    if(cfg.tap.w>0.){
      if(slot<256u){put(256u+slot,i);}
    }else if(slot<256u){
      let j=16u+slot*4u;
      atomicStore(&stats[j],i);
      atomicStore(&stats[j+1u],bitcast<u32>(p.x));
      atomicStore(&stats[j+2u],bitcast<u32>(p.y));
      atomicStore(&stats[j+3u],bitcast<u32>(p.z));
    }
  }
}

// 정지 정밀 급수의 연결 목록을 32개 레인으로 분할한다. 각 셀은 한 레인만 순회한다.
var<workgroup> rowCount:array<atomic<u32>,4>;
@compute @workgroup_size(128)
fn parallelRows(@builtin(local_invocation_index) id:u32,@builtin(workgroup_id) group:vec3u){
  let row=id/32u;
  let lane=id%32u;
  let i=group.x*4u+row;
  let run=refresh()&&i<particleCount();
  if(run&&lane<27u){
    let p=src[i].p.xyz;
    let k=i32(lane);
    let key=cell(p)+vec3i(k%3,k/3%3,k/9)-vec3i(1);
    let pitch=2.401*cfg.fluid.y;
    let reach=2.4001*cfg.fluid.y;
    let gap=max(abs(p-(vec3f(key)+.5)*pitch)-.5*pitch,vec3f(0.));
    if(dot(gap,gap)<=pitch*pitch){
      var cursor=atomicLoad(&offsets[hash(key)]);
      while(cursor>0u){
        let j=cursor-1u;
        cursor=order[j];
        let b=src[j].p.xyz;
        let delta=p-b;
        if(j==i||dot(delta,delta)>reach*reach||any(cell(b)!=key)){continue;}
        let at=atomicAdd(&rowCount[row],1u);
        if(at>=96u){put(10u,6u);break;}
        order[location(i,at)]=j;
      }
    }
  }
  workgroupBarrier();
  if(run&&lane==0u){
    let n=arrayLength(&src);
    if(i==0u){put(39u,1u);}
    order[n+i]=min(96u,atomicLoad(&rowCount[row]));
    atomicMax(&stats[98],order[n+i]);
    for(var k=0u;k<3u;k++){order[2u*n+4u*i+k]=bitcast<u32>(src[i].p[k]);}
  }
}

// 이웃 행의 여덟 부분합을 모은 뒤 입자당 한 레인에서만 전역 상태를 변경한다.
var<workgroup> vectors:array<vec4f,128>;
var<workgroup> squares:array<f32,128>;
var<workgroup> rowPeak:atomic<u32>;
fn parallelVisit(i:u32,id:u32,correction:bool,warm:bool){
  let lane=id%8u;
  let run=i<particleCount()&&!settled();
  var sum=vec4f(0.);
  var diag=0.;
  if(run){
    let a=src[i];
    let n=order[arrayLength(&src)+i];
    var lambda=0.;
    if(correction){lambda=info[i].x;}
    if(lane==0u){
      let grad=-2.*a.normal.w*a.normal.xyz;
      sum=select(vec4f(grad,.193939394+a.normal.w),vec4f(grad*lambda,0.),correction);
    }
    for(var k=lane;k<n;k+=8u){
      let pos=location(i,k);
      let prior=order[pos];
      if(correction&&(prior&inactiveBit)!=0u){continue;}
      let j=prior&(~inactiveBit);
      let b=src[j];
      let dp=(a.p.xyz-b.p.xyz)/cfg.fluid.y;
      let r2=dot(dp,dp);
      if(!correction){
        let skip=r2>=4.||blocked(a,b);
        let marked=select(j,j|inactiveBit,skip);
        if(marked!=prior){order[pos]=marked;}
        if(skip){continue;}
      }
      let r=sqrt(max(r2,1e-10));
      let g=dp*(-.44762328*(1.-.5*r)*(1.-.5*r)/r);
      if(correction){sum+=vec4f((lambda+info[j].x)*g,0.);}
      else{
        let q=1.-r2*.25;
        sum+=vec4f(g,.193939394*q*q*q);
        diag+=dot(g,g);
      }
    }
  }
  vectors[id]=sum;
  if(!correction){squares[id]=diag;}
  workgroupBarrier();
  if(lane==0u&&i<particleCount()){
    if(run){
      for(var k=1u;k<8u;k++){
        sum+=vectors[id+k];
        if(!correction){diag+=squares[id+k];}
      }
      if(correction){atomicMax(&rowPeak,storeCorrection(i,sum.xyz));}
      else{
        let pressure=-max(0.,sum.w-1.)/(diag+dot(sum.xyz,sum.xyz)+.03);
        let excess=storeDensity(i,vec2f(pressure,sum.w));
        if(!warm){atomicMax(&rowPeak,excess);}
      }
    }else if(correction){dst[i]=src[i];}
  }
  if(warm){return;}
  // 마지막 불완전한 입자 행도 동기화한다. 그룹마다 전역 원자 갱신은 한 번이다.
  workgroupBarrier();
  if(id==0u){atomicMax(&stats[select(36u,35u,correction)],atomicLoad(&rowPeak));}
}
@compute @workgroup_size(128)
fn parallelDensity(@builtin(global_invocation_id) tid:vec3u,@builtin(local_invocation_index) id:u32){
  parallelVisit(tid.x/8u,id,false,false);
}
@compute @workgroup_size(128)
fn parallelCorrect(@builtin(global_invocation_id) tid:vec3u,@builtin(local_invocation_index) id:u32){
  parallelVisit(tid.x/8u,id,true,false);
}
@compute @workgroup_size(128)
fn parallelWarmDensity(@builtin(global_invocation_id) tid:vec3u,@builtin(local_invocation_index) id:u32){
  parallelVisit(tid.x/8u,id,false,true);
}
@compute @workgroup_size(64)
fn warmDensity(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i<particleCount()){storeDensity(i,visit(i,0u).xy);}
}
@compute @workgroup_size(64)
fn warmCorrect(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i<particleCount()){storeCorrection(i,visit(i,1u).xyz);}
}
