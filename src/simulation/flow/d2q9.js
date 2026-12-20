// DFG 원통을 2차원 아홉 방향으로 해석하고 CPU·GPU의 벽 링크를 공유한다.
import {domain,inlet} from './domain.js';
import {dfgConfig} from './benchmarks.js';
import {conserveRest} from './wall.js';
import {cpuBalance} from './mass-balance.js';
import {createCheck} from './lbm.js';


export const d2Directions=[[0,0],[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]];
export const d2Opposite=[0,2,1,4,3,6,5,8,7];
export const d2Weights=[4/9,1/9,1/9,1/9,1/9,1/36,1/36,1/36,1/36];
const cx=d2Directions.map(v=>v[0]), cy=d2Directions.map(v=>v[1]);

// 일반 셀은 0, 고체는 UINT_MAX, 교점이 있는 셀만 8개 방향의 거리 행을 가진다.
function cylinder({D:d,nx,ny,size,solid},solver) {
  const map=new Uint32Array(size),distances=[],links=[];
  const Cast=solver.storage==='f64'?Float64Array:Float32Array;
  for(let y=0;y<ny;y++) for(let x=1;x<nx-1;x++){
    const k=x+y*nx,dx=x-.5+(solver.originShift??0)-2*d,dy=y+.5-2*d,c=dx*dx+dy*dy-.25*d*d;
    if(c<=0){solid[k]=1;map[k]=0xffffffff;continue;}
    if(c>2*d+4)continue;
    for(let j=1;j<9;j++){
      const a=cx[j]**2+cy[j]**2,b=dx*cx[j]+dy*cy[j],det=b*b-a*c;
      if(b>=0||det<0)continue;
      const q=solver.intersectionRule==='stable'?c/(-b+Math.sqrt(det)):(-b-Math.sqrt(det))/a;
      if(q>1)continue;
      if(!map[k]){map[k]=distances.length+1;distances.push(0,0,0,0,0,0,0,0);}
      const slot=map[k]+j-2;
      distances[slot]=q;
      // 기준점은 원통 중심이다. 방향과 평행한 q 성분은 외적에서 사라진다.
      links.push({slot,j,k,point:[dx+q*cx[j],dy+q*cy[j]],arm:(dx*cy[j]-dy*cx[j])/d});
    }
  }
  const qGeom=Cast.from(distances),q=solver.wallRule==='half'?qGeom.map(x=>x ? .5 : 0):qGeom;
  return {map,qGeom,q,links,fallback:0};
}

export function buildD2Case(d,options={}) {
  const solver={lattice:'d2q9',collision:'bgk',storage:'mixed',accumulation:'plain',inletRule:'legacy',wallRule:'bfl',uLat:.04,...options};
  if(![10,20,40,80,160].includes(d)||![.01,.02,.04].includes(solver.uLat))throw Error('D2Q9 격자 또는 속도 불일치');
  for(const [key,allowed] of Object.entries({
    lattice:['d2q9'],collision:['bgk','trt'],storage:['mixed','f64','f64q32'],accumulation:['plain','kahan'],
    inletRule:['legacy','face'],wallRule:['bfl','half','quadratic','conservative','bfl2']
  }))if(!allowed.includes(solver[key]))throw Error('D2Q9 미지원 조건 · '+key);
  const shift=solver.originShift??0;
  if(![0,.25,.5].includes(shift)||!['analytic','stable'].includes(solver.intersectionRule??'analytic')||
     !['legacy','face'].includes(solver.outletRule??'legacy'))throw Error('원통 교점 또는 원점 조건 오류');
  const grid=domain(null,270,d,{dims:[22*d+2,41*d/10,1],offset:[2*d-1+shift,2*d,2*d-.5]});
  grid.channel=true;
  grid.solver=solver;
  grid.boundary=cylinder(grid,solver);
  return {grid,config:dfgConfig(d,solver)};
}

export function d2Budget({size:n,boundary:b},limits) {
  const stride=Math.max(32,limits.minUniformBufferOffsetAlignment);
  const batch=Math.min(256,Math.max(8,Math.floor(12_000_000/n)));
  const params=batch*stride,distributions=2*9*n*4;
  const wallBytes=b.q.length*8,header=20+wallBytes;
  const cells=Math.ceil(n/128);
  const buffers=[distributions/2,distributions/2,(n+b.q.length)*4,wallBytes,4,16*n,16*n,cells*16,16];
  const staging=header+n*16;
  const total=buffers.reduce((s,v)=>s+v,0)+staging+params;
  if(total>768*2**20||Math.max(...buffers)>limits.maxStorageBufferBindingSize||
    Math.max(staging,params,...buffers)>limits.maxBufferSize||limits.maxStorageBuffersPerShaderStage<6||
    cells>limits.maxComputeWorkgroupsPerDimension||limits.maxComputeInvocationsPerWorkgroup<128||
    limits.maxComputeWorkgroupSizeX<128)throw Error('D2Q9 GPU 버퍼 또는 작업 그룹 한도 초과');
  return {distributions,params,stride,batch,header,wallBytes,staging,total};
}

export function d2Force(boundary,impulses,stride=1,audit=false) {
  let x=0,y=0,m=0;
  for(const {slot,j,arm} of boundary.links){
    const z=impulses[stride*slot];
    x+=z*cx[j];y+=z*cy[j];m+=z*arm;
  }
  if(audit){
    const upper=[0,0],lower=[0,0],slots=new Set();
    const links=boundary.links.map(({slot,j,k,point})=>{
      if(slots.has(slot))throw Error('원통 링크 중복');
      slots.add(slot);
      const z=impulses[stride*slot],side=point[1]>=0?upper:lower;
      side[0]+=z*cx[j];side[1]+=z*cy[j];
      return {slot,j,k,point,impulse:z};
    });
    boundary.exchange={upper,lower,links};
  }
  return [x,y,0,0,0,m];
}

export function d2Speed(step,config) {
  return config.conditions.uLat*(step>=config.ramp?1:(1-Math.cos(Math.PI*step/config.ramp))*.5);
}

function equilibrium(i,r,u,v,shifted){
  const s=3*(cx[i]*u+cy[i]*v);
  if(shifted)return d2Weights[i]*((r-1)+r*(s+.5*s*s-1.5*(u*u+v*v)));
  return d2Weights[i]*r*(1+s+.5*s*s-1.5*(u*u+v*v));
}

export function d2Initial(input,velocity,grid,config){
  const shifted=config.solver.population==='shifted',u=d2Speed(0,config);
  if(shifted&&!u)return;
  for(let i=0;i<9;i++)input.fill(equilibrium(i,1,u,0,shifted),i*grid.size,(i+1)*grid.size);
  if(u)for(let k=0;k<grid.size;k++)if(!grid.solid[k])velocity[3*k]=u;
}

function cpuD2(grid,config) {
  const {size:n,nx,ny,solid,boundary:b}=grid;
  const {solver,ramp}=config;
  const {omega,tau,odd}=config.conditions.levels[0];
  const shifted=solver.population==='shifted';
  const conservative=solver.wallRule==='conservative';
  const centered=solver.forceMode==='centered';
  const bfl2=solver.wallRule==='bfl2',quadratic=bfl2||solver.wallRule==='quadratic',face=solver.inletRule==='face';
  const Storage=solver.storage==='mixed'?Float32Array:Float64Array;
  const rho=new Float64Array(n).fill(1),velocity=new Float64Array(3*n),f=new Float64Array(9);
  const offsets=cx.map((u,i)=>u+nx*cy[i]),force=new Float64Array(b.q.length),ends=[];
  let input=new Storage(n*9),output=new Storage(n*9),steps=0;
  d2Initial(input,velocity,grid,config);
  for(let y=0;y<ny;y++)ends.push(nx*y,nx*y+nx-1);

  const mass=cpuBalance(grid,config,d2Directions,d2Opposite,input);
  function ghost(k,a,r,u,v){
    rho[k]=r;velocity[3*k]=u;velocity[3*k+1]=v;
    for(let i=0;i<9;i++){
      output[i*n+k]=equilibrium(i,r,u,v,shifted)+output[i*n+a]-equilibrium(i,rho[a],velocity[3*a],velocity[3*a+1],shifted);
    }
  }
  function step(){
    mass?.move(input);
    const speed=d2Speed(steps+1,config),du=speed-d2Speed(steps,config);
    for(let y=0;y<ny;y++){
      for(let k=y*nx+1;k<(y+1)*nx-1;k++){
        if(solid[k])continue;
        const row=b.map[k];
        let leak=0,r=f[0]=input[k];
        for(let i=1;i<9;i++){
          const j=d2Opposite[i],slot=row+j-2,q=row?b.q[slot]:0;
          const src=k-offsets[i];
          if(q){
            const a=input[n*j+k];
            if(q<.5){
              const back=input[n*j+k+offsets[i]],t=1-2*q;
              f[i]=quadratic?q*(2*q+1)*a+t*(2-t)*back-q*t*input[n*j+k+2*offsets[i]]:back+2*q*(a-back);
            }else{
              const back=input[n*i+k];
              // 반사 후 위치 1−2q, 1, 2의 분포를 유체 노드 0에서 보간한다.
              f[i]=bfl2?a/(q*(2*q+1))+(2*q-1)*(back/q-input[n*i+k+offsets[i]]/(2*q+1)):back+(.5/q)*(a-back);
            }
            if(mass)leak+=f[i]-a;
            if(steps>=ramp){
              // 원통 전체의 정지 힘과 모멘트는 모두 0이다.
              const w=d2Weights[i];
              force[slot]+=centered?(shifted?a+f[i]:(a-w)+(f[i]-w)):a+f[i]+(shifted?2*w:0);
            }
          }else f[i]=(y-cy[i]<0||y-cy[i]>=ny)?input[n*j+k]:input[n*i+src];
          r+=f[i];
        }
        if(mass&&row){
          const old=f[0];
          if(conservative){conserveRest(f,leak,d2Weights,shifted);r-=leak;}
          mass.reflect(leak,f[0]-old);
        }
        const dr=r;
        if(shifted)r++;
        if(!(r>0&&Number.isFinite(r)))throw Error('D2Q9 밀도 오류');
        const u=(f[1]-f[2]+f[5]-f[6]+f[7]-f[8])/r,v=(f[3]-f[4]+f[5]-f[6]-f[7]+f[8])/r;
        if(!((u+du)**2+v*v<=.25**2/3))throw Error('D2Q9 마하수 한계 초과');
        rho[k]=r;velocity[3*k]=u+du;velocity[3*k+1]=v;
        const common=(shifted?0:1)-1.5*(u*u+v*v),change=-1.5*du*(2*u+du);
        output[k]=f[0]+omega*((shifted?d2Weights[0]*(dr+r*common):r*d2Weights[0]*common)-f[0])+r*d2Weights[0]*change;
        for(let i=1;i<9;i+=2){
          const s=3*(cx[i]*u+cy[i]*v),ds=3*cx[i]*du,w=d2Weights[i]*r;
          const eq=shifted?d2Weights[i]*(dr+r*(common+.5*s*s)):w*(common+.5*s*s);
          const even=omega*(eq-.5*(f[i]+f[i+1]))+w*(change+ds*(s+.5*ds));
          const antisym=odd*(w*s-.5*(f[i]-f[i+1]))+w*ds;
          output[n*i+k]=f[i]+even+antisym;
          output[n*(i+1)+k]=f[i+1]+even-antisym;
        }
      }
      const a=y*nx+1,z=(y+1)*nx-2,target=speed*inlet(y,ny);
      ghost(a-1,a,rho[a],face?2*target-velocity[3*a]:target,0);
      const dx=velocity[3*z]-velocity[3*z-3];
      const outlet=solver.outletRule==='face';
      const gradient=outlet?2*dx-velocity[3*z-3]+velocity[3*z-6]:dx;
      const targetRho=1+(tau-.5)*gradient;
      ghost(z+1,z,outlet?2*targetRho-rho[z]:targetRho,velocity[3*z]+dx,velocity[3*z+1]);
    }
    [input,output]=[output,input];
    steps++;
  }
  return {massBalance:mass&&(()=>mass.read(input)),get populations(){return input;},grid,rho,velocity,step,check:createCheck(rho,velocity,ends),
    takeLoads(){const raw=d2Force(b,force,1,steps===config.maxSteps);force.fill(0);return raw;},
    allocatedBytes:2*input.byteLength+rho.byteLength+2*velocity.byteLength+b.map.byteLength+b.q.byteLength+force.byteLength+(mass?.allocatedBytes??0)};
}

export async function d2Lattice(gpu,grid,config) {
  if(!gpu){
    if(config.solver.accumulation!=='plain')throw Error('CPU 전용 D2Q9는 기본 합산을 사용합니다.');
    return cpuD2(grid,config);
  }
  if(config.solver.storage!=='mixed')throw Error('D2Q9 GPU에서 f64 분포를 지원하지 않습니다.');
  const {gpuD2}=await import('./d2q9-gpu.js');
  return gpuD2(gpu,grid,config);
}
