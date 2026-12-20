// 면 예측 유량을 한 번 쓰고 셀이 양방향으로 모아 압력 보정식과 연속 잔차를 푼다.
@group(0) @binding(0) var<storage,read> prediction:array<vec4f>;
@group(0) @binding(1) var<storage,read> offsets:array<u32>;
@group(0) @binding(2) var<storage,read> links:array<vec2i>;
@group(0) @binding(3) var<storage,read_write> flux:array<f32>;
@group(0) @binding(4) var<storage,read_write> system:array<vec2f>;
@group(0) @binding(5) var<storage,read_write> source:array<f32>;
@group(0) @binding(6) var<storage,read_write> targetPressure:array<f32>;
@group(0) @binding(7) var<storage,read_write> squared:array<f32>;

@compute @workgroup_size(64) fn faces(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&flux)){return;}
  let f=prediction[i];
  flux[i]=f.x+f.y*f.z;
}

@compute @workgroup_size(64) fn gather(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&system)){return;}
  var row=vec2f(0.0);
  var compensation=vec2f(0.0);
  for(var j=offsets[i];j<offsets[i+1];j++){
    let l=links[j];
    let f=abs(l.x)-1;
    let term=vec2f(-f32(sign(l.x))*flux[f],prediction[f].y)-compensation;
    let next=row+term;
    compensation=(next-row)-term;
    row=next;
  }
  system[i]=row;
  source[i]=0.0;
}

@compute @workgroup_size(64) fn jacobi(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&system)){return;}
  var rhs=system[i].x;
  for(var j=offsets[i];j<offsets[i+1];j++){
    let l=links[j];
    if(l.y>=0){rhs+=prediction[abs(l.x)-1].y*source[l.y];}
  }
  targetPressure[i]=0.2*source[i]+0.8*rhs/system[i].y;
}

var<workgroup> partial:array<f32,64>;
@compute @workgroup_size(64) fn residual(@builtin(global_invocation_id) gid:vec3u,
  @builtin(local_invocation_index) i:u32,@builtin(workgroup_id) group:vec3u){
  var value=0.0;
  if(gid.x<arrayLength(&system)){value=system[gid.x].x;}
  partial[i]=value*value;
  workgroupBarrier();
  for(var stride=32u;stride>0u;stride/=2u){
    if(i<stride){partial[i]+=partial[i+stride];}
    workgroupBarrier();
  }
  if(i==0u){squared[group.x]=partial[0];}
}

// 각 셀은 자신이 소유한 면만 쓴다. 이웃의 보정압 접근은 Jacobi 종료 후에 한한다.
@compute @workgroup_size(64) fn correctFlux(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&system)){return;}
  for(var j=offsets[i];j<offsets[i+1];j++){
    let l=links[j];
    if(l.x>0){
      let f=l.x-1;
      var delta=source[i];
      if(l.y>=0){delta-=source[l.y];}
      flux[f]+=prediction[f].y*delta;
    }
  }
}
