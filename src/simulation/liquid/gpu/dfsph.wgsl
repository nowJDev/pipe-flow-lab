// 이웃 행을 읽어 압축 잔차와 승수를 구한 뒤 전체 판정 후 속도만 갱신한다.
struct Row { wall:vec4f, normal:vec4f, coeff:vec4f }
struct Info { n:u32, limit:u32, ratio:f32, tolerance:f32 }
struct Stats { count:f32, mean:f32, peak:f32, valid:f32, stop:f32 }
@group(0) @binding(0) var<storage,read_write> rows:array<Row>;
@group(0) @binding(1) var<storage,read_write> edges:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> vel:array<vec4f>;
@group(0) @binding(3) var<storage,read_write> rates:array<vec2f>;
@group(0) @binding(4) var<storage,read_write> stats:Stats;
@group(0) @binding(5) var<uniform> info:Info;

@compute @workgroup_size(128)
fn predict(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=info.n||stats.stop!=0){return;}
  let a=rows[i];
  let v=vel[i].xyz;
  var b=-2*a.normal.w*dot(v-a.wall.xyz,a.normal.xyz);
  for(var k=u32(a.coeff.z);k<u32(a.coeff.w);k++){
    let e=edges[k];
    b+=dot(v-vel[u32(e.w)].xyz,e.xyz);
  }
  let err=max(0.0,b*info.ratio+select(0.0,a.coeff.x-1,info.tolerance>0.0005));
  rates[i]=vec2f(err,select(0.0,-0.36*err/(info.ratio*max(1e-7,a.coeff.y)),a.coeff.y>=1e-7));
}
@compute @workgroup_size(1)
fn reduce(){
  if(stats.stop!=0){return;}
  var sum=0.0;var valid=0.0;var peak=0.0;
  for(var i=0u;i<info.n;i++){
    let e=rates[i].x;
    if(rows[i].coeff.x>=0.9&&rows[i].coeff.y>1e-7){sum+=e;valid+=1;}
    peak=max(peak,e);
  }
  let mean=sum/max(valid,1.0);
  let done=u32(stats.count)>=info.limit||(stats.count>=2&&select(peak,mean,valid>0)<=info.tolerance);
  stats=Stats(stats.count+select(1.0,0.0,done),mean,peak,valid,select(0.0,1.0,done));
}
@compute @workgroup_size(128)
fn correct(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=info.n||stats.stop!=0){return;}
  let a=rows[i];let l=rates[i].y;
  var d=-2*l*a.normal.w*a.normal.xyz;
  for(var k=u32(a.coeff.z);k<u32(a.coeff.w);k++){
    let e=edges[k];
    d+=(l+rates[u32(e.w)].y)*e.xyz;
  }
  var v=vel[i].xyz+d;
  if(a.normal.w>0.19){v-=min(0.0,dot(v-a.wall.xyz,a.normal.xyz))*a.normal.xyz;}
  vel[i]=vec4f(v,0);
}
