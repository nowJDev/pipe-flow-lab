// 입자별 기준점을 유지하고 변경된 셀 양쪽의 이웃 행만 갱신한다.
fn rowAnchor(i:u32)->vec3f{
  let k=2u*arrayLength(&src)+4u*i;
  return vec3f(bitcast<f32>(order[k]),bitcast<f32>(order[k+1u]),bitcast<f32>(order[k+2u]));
}
fn markNeighbors(c:vec3i){
  // 충돌한 해시는 추가 갱신만 일으킨다. 후보 선택은 실제 셀 좌표로 검사한다.
  for(var k=0;k<27;k++){
    let h=hash(c+vec3i(k%3,k/3%3,k/9)-vec3i(1))%12800u;
    atomicOr(&stats[640u+h/32u],1u<<(h%32u));
  }
}
@compute @workgroup_size(64)
fn anchorCells(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=particleCount()){return;}
  var p=src[i].p.xyz;
  var moved=true;
  if(word(30u)!=1u){
    let c=cell(p);
    if(i<word(84u)){
      let old=rowAnchor(i);
      let before=cell(old);
      moved=any(c!=before)||!(distance(old,p)<.199*cfg.fluid.y);
      if(!moved){p=old;}
      else if(any(c!=before)){markNeighbors(before);}
    }
    if(moved){markNeighbors(c);}
  }
  if(moved){
    let k=2u*arrayLength(&src)+4u*i;
    for(var axis=0u;axis<3u;axis++){order[k+axis]=bitcast<u32>(p[axis]);}
  }
  order[i]=atomicExchange(&offsets[hash(cell(p))],i+1u);
}
@compute @workgroup_size(64)
fn compactRows(@builtin(global_invocation_id) tid:vec3u){
  let i=tid.x;
  if(i>=particleCount()){return;}
  let p=rowAnchor(i);
  let c=cell(p);
  let mark=hash(c)%12800u;
  if(word(30u)!=1u&&(word(640u+mark/32u)&(1u<<(mark%32u)))==0u){return;}
  // 기준점 vec3의 남은 한 단어를 사용한다. 행마다 한 번만 슬롯을 예약한다.
  let k=atomicAdd(&stats[100],1u);
  order[2u*arrayLength(&src)+4u*k+3u]=i;
}
@compute @workgroup_size(64)
fn localRows(@builtin(global_invocation_id) tid:vec3u){
  if(tid.x>=word(100u)){return;}
  let i=order[2u*arrayLength(&src)+4u*tid.x+3u];
  let p=rowAnchor(i);
  let c=cell(p);
  let pitch=2.401*cfg.fluid.y;
  var count=0u;
  for(var k=0;k<27;k++){
    let key=c+vec3i(k%3,k/3%3,k/9)-vec3i(1);
    let gap=max(abs(p-(vec3f(key)+.5)*pitch)-.5*pitch,vec3f(0.));
    if(dot(gap,gap)>pitch*pitch){continue;}
    var cursor=atomicLoad(&offsets[hash(key)]);
    while(cursor!=0u){
      let j=cursor-1u;
      cursor=order[j];
      let q=rowAnchor(j);
      if(j==i||distance(p,q)>2.4001*cfg.fluid.y||any(cell(q)!=key)){continue;}
      if(count>=96u){put(10u,6u);break;}
      order[location(i,count)]=j;
      count++;
    }
  }
  order[arrayLength(&src)+i]=count;
  atomicMax(&stats[98],count);
  if(word(93u)!=0u){atomicAdd(&stats[39],1u);}
}
