// DFG의 두 단면을 실제로 가로지른 분포와 곡면 반사 결손을 영역 질량 변화와 대조한다.

export function tracking(grid,config){
  if(!config.trackMass && config.solver?.wallRule!=='conservative')return false;
  if(!grid.channel||!grid.boundary||grid.nz!==1)throw Error('질량 수지와 보존형 벽은 고정 원통 전용입니다.');
  return true;
}

export function balance(deltaMass,boundary,wallRaw,correction,steps){
  const wall=wallRaw+correction,source=0,residual=deltaMass-boundary-wall-source;
  if(![deltaMass,boundary,wallRaw,correction,residual].every(Number.isFinite))throw Error('질량 수지 수치 오류');
  return {steps,deltaMass,boundary,wallRaw,correction,wall,source,residual};
}

// 복사층으로 가는 링크와 같은 경로를 되돌아오는 링크의 정지 가중치는 같다.
// 상하단 밖으로 나가는 대각선은 그 자리에서 반사되어 복사층을 통과하지 않는다.
function external({nx,ny},dirs,opp,addr,add){
  for(let y=0;y<ny;y++)for(const side of [-1,1]){
    const k=y*nx+(side<0?1:nx-2);
    dirs.forEach(([x,v],j)=>{
      if(x===side && y+v>=0 && y+v<ny)add(k,addr(k,j),addr(k+x+nx*v,opp[j]));
    });
  }
}

export function cpuBalance(grid,config,dirs,opp,initial){
  if(!tracking(grid,config))return;
  const {nx,size,solid}=grid;
  const addr=dirs.length===9?(k,i)=>i*size+k:(k,i)=>k*19+i;
  const start=Float64Array.from(dirs,(_,i)=>initial[addr(1,i)]);
  const links=[];
  external(grid,dirs,opp,addr,(_,a,b)=>links.push(a,b));
  const pairs=Uint32Array.from(links);
  let steps=0,boundary=0,wallRaw=0,correction=0;
  return {
    allocatedBytes:start.byteLength+pairs.byteLength,
    move(input){
      steps++;
      for(let j=0;j<pairs.length;j+=2)boundary+=input[pairs[j+1]]-input[pairs[j]];
    },
    reflect(delta,change){wallRaw+=delta;correction+=change;},
    read(input){
      let mass=0;
      for(let k=1;k<size;k++)if(k%nx!==0 && k%nx!==nx-1 && !solid[k]){
        for(let i=0;i<dirs.length;i++)mass+=input[addr(k,i)]-start[i];
      }
      return balance(mass,boundary,wallRaw,correction,steps);
    }
  };
}

// 스텝당 한 번 경계 셀만 방문한다. 같은 소유자의 모든 링크를 합친 뒤 정지항을 보정한다.
// 검사 시점에는 충돌 후의 분포를 읽어 초기 분포와의 차이를 모든 유체 셀에서 독립 합산한다.
export function massPlan(grid,config,dirs,opp){
  if(!tracking(grid,config))return;
  const {size:n,nx,boundary:b}=grid,owners=[];
  const d2=dirs.length===9;
  external(grid,dirs,opp,(k,i)=>i*n+k,(k,a,z)=>owners.push(k,a,z,1));
  for(let k=0;k<n;k++){
    if(d2?b.map[k]&&b.map[k]!==0xffffffff:b.offsets[k+1]>b.offsets[k])owners.push(k,0,0,0);
  }
  const count=owners.length/4,parts=Math.ceil(n/128);
  const bytes=16*count+4*parts;
  const total=4*owners.length+16*count+2*bytes;
  const conservative=config.solver.wallRule==='conservative',quadratic=config.solver.wallRule==='quadratic';
  const walls=d2?dirs.slice(1).map((_,index)=>{
    const i=index+1,j=opp[i],[x,y]=dirs[i];
    return `{
      let q=bitcast<f32>(links[${n}u+row+${j}u-2u]);
      if(q>0.){
        let out=f[${j*n}u+k];
        let delta=bitcast<u32>(${x+y*nx}i);
        var back:f32;
        if(q<.5){
          let other=f[${j*n}u+k+delta];
          ${quadratic?`let t=1.-2.*q;
          back=q*(2.*q+1.)*out+t*(2.-t)*other-q*t*f[${j*n}u+k+2u*delta];`:'back=other+2.*q*(out-other);'}
        }else{
          let other=f[${i*n}u+k];
          back=other+.5/q*(out-other);
        }
        w+=back-out;
      }
    }`;
  }).join('\n'):`
    for(var i=1u;i<19u;i++){
      let idx=links[row+i];
      if(idx<0x80000000u){continue;}
      let j=idx&0x7fffffffu;
      let out=f[links[j]];
      let other=f[links[j+1u]];
      let back=other+bitcast<f32>(links[j+2u])*(out-other)${quadratic?'+bitcast<f32>(links[j+4u])*(f[links[j+3u]]-other)':''};
      w+=back-out;
    }`;
  async function create(device,allocate,populations,map,initial){
    const code=`
@group(0) @binding(0) var<storage,read> f:array<f32>;
@group(0) @binding(1) var<storage,read> links:array<u32>;
@group(0) @binding(2) var<storage,read> owners:array<vec4u>;
@group(0) @binding(3) var<storage,read_write> stats:array<f32>;
@group(0) @binding(4) var<storage,read_write> errors:array<vec4f>;

@compute @workgroup_size(128)
fn exchange(@builtin(global_invocation_id) id:vec3u){
  let t=id.x;
  if(t>=${count}u){return;}
  let owner=owners[t];
  let k=owner.x;
  var v=vec4f(0.);
  if(owner.w==1u){
    v.x=f[owner.z]-f[owner.y];
  }else{
    let row=links[k];
    var w=0.;
    ${walls}
    v.y=w;
    ${conservative?'v.z=(f[k]-w)-f[k];':''}
  }
  let a=t*4u;
  let old=vec4f(stats[a],stats[a+1u],stats[a+2u],0.);
  let inc=v-errors[t];
  let next=old+inc;
  errors[t]=(next-old)-inc;
  stats[a]=next.x;stats[a+1u]=next.y;stats[a+2u]=next.z;
}
var<workgroup> partial:array<f32,128>;
@compute @workgroup_size(128)
fn measure(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) i:u32){
  let k=id.x;
  let x=k%${nx}u;
  var change=0.;
  if(k<${n}u && x!=0u && x!=${nx-1}u && links[k]!=0xffffffffu){
    ${dirs.map((_,j)=>`change+=f[${n*j}u+k]-(${initial[n*j]}f);`).join('\n')}
  }
  partial[i]=change;
  for(var j=64u;j>0u;j>>=1u){
    workgroupBarrier();
    if(i<j){partial[i]+=partial[i+j];}
  }
  if(i==0u){stats[${count*4}u+k/128u]=partial[0];}
}`;
    const B=GPUBufferUsage;
    const table=allocate(owners.length*4,B.STORAGE,Uint32Array.from(owners));
    const stats=allocate(bytes,B.STORAGE|B.COPY_SRC);
    const errors=allocate(count*16,B.STORAGE);
    const module=device.createShaderModule({code});
    const [exchange,measure]=await Promise.all(['exchange','measure'].map(entryPoint=>
      device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})));
    const bind=(p,ids)=>populations.map(f=>device.createBindGroup({layout:p.getBindGroupLayout(0),
      entries:ids.map(binding=>({binding,resource:{buffer:[f,map,table,stats,errors][binding]}}))}));
    const flows=bind(exchange,[0,1,2,3,4]),cells=bind(measure,[0,1,3]);
    let latest,steps=0;
    return {
      encode(pass,j){
        pass.setPipeline(exchange);pass.setBindGroup(0,flows[j%2]);pass.dispatchWorkgroups(Math.ceil(count/128));
        steps=j+1;
      },
      inspect(pass){
        pass.setPipeline(measure);pass.setBindGroup(0,cells[steps%2]);pass.dispatchWorkgroups(parts);
      },
      copy(encoder,staging,offset){encoder.copyBufferToBuffer(stats,0,staging,offset,bytes);},
      read(data,offset){
        const v=new Float32Array(data,offset,bytes/4);
        let mass=0,boundary=0,wall=0,correction=0;
        for(let j=0;j<4*count;j+=4){boundary+=v[j];wall+=v[j+1];correction+=v[j+2];}
        for(let j=4*count;j<v.length;j++)mass+=v[j];
        latest=balance(mass,boundary,wall,correction,steps);
      },
      massBalance:()=>latest
    };
  }
  return {total,bytes,create};
}
