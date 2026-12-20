// CPU와 같은 방향표를 펼쳐 각 셀에서 이동·충돌과 인접 입출구 외삽을 수행한다.
import { momentShader } from './moments.js';
import { directions, weights, opposite } from './lbm.js';

function collisionSource(rates,shifted) {
  if(rates.collision==='bgk') return {prefix:'',delta:i=>`p.omega*(e-f${i})`};
  const prefix=directions.map((d,i)=>`let d${i}= ${shifted?'eqDr':'eq'}(${weights[i]},vec3f(${d}),vec4f(r,u)${shifted?',dr':''})-f${i};`).join('\n');
  if(rates.collision==='mrt') {
    const {code,delta}=momentShader(directions,weights,rates);
    return {prefix:prefix+'\n'+code,delta};
  }
  return {prefix,delta:i=>i===0?'p.omega*d0':
    `(.5*p.omega*(d${i}+d${opposite[i]})+.5*${rates.odd}f*(d${i}-d${opposite[i]}))`};
}

export function flowShader(rates,extended=false,face=false,{population,workgroupSize=128,wallRule,block,deltaField,activeList}={}) {
  const conservative=wallRule==='conservative';
  const shifted=population==='shifted';
  const collision=collisionSource(rates,shifted);
  return `
struct Params { inflow:f32, du:f32, omega:f32, nx:u32, size:u32, ny:u32, localGrid:u32, channel:u32 };
@group(0) @binding(0) var<storage,read> fin:array<f32>;
@group(0) @binding(1) var<storage,read_write> fout:array<f32>;
@group(0) @binding(2) var<storage,read> link:array<u32>;
@group(0) @binding(3) var<storage,read_write> field:array<vec4f>;
@group(0) @binding(4) var<uniform> p:Params;
@group(0) @binding(5) var<storage,read_write> fault:atomic<u32>;
${shifted?`fn eqDr(w:f32,c:vec3f,h:vec4f,dr:f32)->f32 {
 let s=3.*dot(h.yzw,c);
 return w*(dr+h.x*(s+.5*s*s-1.5*dot(h.yzw,h.yzw)));
}
fn eq(w:f32,c:vec3f,h:vec4f)->f32 {
 return eqDr(w,c,h,h.x-1.);
}`:`fn eq(w:f32, c:vec3f, h:vec4f)->f32 {
 let dot3=3.*dot(h.yzw,c);
 return w*h.x*(1. + dot3 + .5*dot3*dot3 - 1.5*dot(h.yzw,h.yzw));
}`}
fn population(base:u32, i:u32, regular:u32${conservative?',leak:ptr<function,f32>':''})->f32 {
 if(base==0u){return fin[regular];}
 let idx=link[base+i];
 if(idx<0x80000000u){return fin[idx];}
 let j=idx&0x7fffffffu;
 let b=fin[link[j+1u]];
 let back=b+bitcast<f32>(link[j+2u])*(fin[link[j]]-b)${extended?'+bitcast<f32>(link[j+4u])*(fin[link[j+3u]]-b)':''};
 ${conservative?'*leak+=back-fin[link[j]];':''}
 return back;
}
@compute @workgroup_size(${workgroupSize})
fn main(@builtin(global_invocation_id) id:vec3u) {
 let n=p.size;
 ${activeList?`let end=arrayLength(&link)-1u;
 let count=link[end];
 if(id.x>=count){return;}
 let k=link[end-count+id.x];`:`let k=id.x;
 if(k>=n || link[k]==0xffffffffu){return;}`}
 ${block?`let base=(k>>9u)<<9u;
 let width=min(512u,n-base);
 let cell=k+18u*base;
 let stride=vec3i(1,8,64);`:`let width=n;
 let cell=k;
 let stride=vec3i(1,i32(p.nx),i32(p.nx*p.ny));`}
 var r=0.;
 var m=vec3f(0.);
 ${conservative?'var leak=0.;':''}
 ${directions.map((d,i)=>(conservative&&i===0?'var f':'let f')+i+'=population(link[k],'+i+'u,'+i+'u*width+cell-bitcast<u32>(dot(vec3i('+d+'),stride))'+(conservative?',&leak':'')+'); r+=f'+i+'; m+=f'+i+'*vec3f('+d+');').join('\n')}
 ${conservative?`
 f0-=leak;r-=leak;
 if(link[k]!=0u && !(${weights.map((w,i)=>`f${i}>=(-${shifted?w:0}f)`).join(' && ')})){atomicOr(&fault,4u);return;}`:''}
 ${shifted?'let dr=r; r=1.+dr;':''}
 if (!(r>0.) || bitcast<u32>(r)>=0x7f800000u) { atomicOr(&fault,1u); return; }
 let u=m/r;
 let v=u+vec3f(p.du,0.,0.);
 if (!(dot(v,v)<=0.25*0.25/3.) || bitcast<u32>(dot(v,v))>=0x7f800000u) {
   atomicOr(&fault,2u); return;
 }
 let h=vec4f(r,v);
 field[k]=${deltaField?'vec4f(dr,v)':'h'};
 let x=k%p.nx;
 let edge=p.localGrid==0u && (x==1u || x==p.nx-2u);
 let b=select(k+1u,k-1u,x==1u);
 var hb=select(vec4f(1.,v),vec4f(r,p.inflow,0.,0.),x==1u);
 if (edge){
   if(p.channel==1u && x==1u){
     let y=(f32(k/p.nx)+.5)/f32(p.ny);
     hb.y=p.inflow*6.*y*(1.-y);
     ${face?'hb.y=2.*hb.y-v.x;':''}
   }
   field[b]=${deltaField?'vec4f(select(0.,dr,x==1u),hb.yzw)':'hb'};
 }
 let baseEq=${shifted?'':'1.'}-1.5*dot(u,u);
 ${collision.prefix}
 let diff=-1.5*p.du*(2.*u.x+p.du);
 ${directions.map((d,i)=>`{
 let c=vec3f(${d});
 let w=${weights[i]};
 let s=3.*dot(c,u);
 let ds=3.*c.x*p.du;
 let e=${shifted?'w*(dr+r*(baseEq+s+.5*s*s))':'w*r*(baseEq+s+.5*s*s)'};
 let q=f${i}+${collision.delta(i)}+w*r*(diff+ds*(1.+s+.5*ds));
 fout[${i}u*width+cell]=q;
 if(edge){fout[${i}u*n+b]=eq(w,c,hb)+q-eq(w,c,h);}
 }`).join('\n')}
}

// 내부 두 단면의 쓰기가 끝난 다음 자연 유출 경계를 복원한다.
@compute @workgroup_size(128)
fn outlet(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=p.ny){return;}
 let k=(id.x+1u)*p.nx-2u;
 let h=field[k];
 let dx=h.y-field[k-1u].y;
 let hb=vec4f(1.+(1./p.omega-.5)*dx,h.y+dx,h.zw);
 field[k+1u]=hb;
 ${directions.map((d,i)=>`{
   let c=vec3f(${d});
   let w=${weights[i]};
   let a=${i}u*p.size+k;
   fout[a+1u]=eq(w,c,hb)+fout[a]-eq(w,c,h);
 }`).join('\n')}
}`;
}

export const wgsl=flowShader({collision:'bgk'});
