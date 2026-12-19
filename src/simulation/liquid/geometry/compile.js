// 로컬 암시적 형상에서 벽 메시, 계측 구역과 출구를 만든다.
import {sections} from './regions.js';

import asymmetric from '../shapes/asymmetric.js';
import interiors from '../shapes/interiors.js';
import outlets from '../shapes/outlets.js';
import sculptures from '../shapes/sculptures.js';
import {variant} from '../shapes/variants.js';
export const catalog={...asymmetric,...interiors,...outlets,...sculptures};
const variants=new Map();
export function model(type){
  if(Object.hasOwn(catalog,type))return catalog[type];
  const base={hourglassWide:'hourglass',vented:'pythagoras',twinClosed:'twin'}[type];
  if(!base||!Object.hasOwn(catalog,base))return;
  if(!variants.has(type))variants.set(type,variant(catalog[base],type));
  return variants.get(type);
}

const edges=[];
for(let k=0;k<8;k++)for(let bit=1;bit<8;bit*=2)if(!(k&bit))edges.push([k,k+bit]);

// Surface Nets. 부호가 바뀐 모서리를 공유하는 네 셀을 한 번만 연결한다.
export function extract(spec,step=1){
  const b=spec.bounds,origin=b.slice(0,3).map(x=>Math.floor(x/step)*step-2.47*step);
  const [nx,ny,nz]=origin.map((o,k)=>Math.ceil((b[k+3]-o)/step)+4);
  if(!(nx*ny*nz>0&&nx*ny*nz<16000000))throw RangeError('형상 격자 한도 초과');
  const plane=nx*ny,stride=[1,nx,plane],field=new Float32Array(plane*2),indices=new Int32Array(plane*2);
  const position=[],index=[],v=new Float64Array(8),offset=[0,1,nx,nx+1];
  for(let z=0;z<nz;z++){
    const layer=(z%2)*plane,other=plane-layer;
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const k=x+y*nx;
      const f=spec.wall(origin[0]+x*step,origin[1]+y*step,origin[2]+z*step);
      if(!Number.isFinite(f))throw Error('형상 거리 오류 · '+spec.id);
      field[layer+k]=f;
    }
    if(!z)continue;
    for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){
      const k=x+y*nx;
      let mask=0;
      for(let i=0;i<4;i++){
        if((v[i]=field[other+k+offset[i]])<0)mask|=1<<i;
        if((v[i+4]=field[layer+k+offset[i]])<0)mask|=16<<i;
      }
      if(!mask||mask===255)continue;
      let X=0,Y=0,Z=0,n=0;
      for(const [a,b] of edges){
        if((v[a]<0)===(v[b]<0))continue;
        const t=v[a]/(v[a]-v[b]);
        X+=(a&1)+t*((b-a)&1);
        Y+=((a>>1)&1)+t*(((b-a)>>1)&1);
        Z+=(a>>2)+t*((b-a)>>2);
        n++;
      }
      const id=position.length/3;
      position.push((origin[0]+step*(x+X/n))*.001,(origin[1]+step*(y+Y/n))*.001,(origin[2]+step*(z-1+Z/n))*.001);
      indices[layer+k]=id;
      stride[2]=layer-other;
      for(let j=0;j<3;j++){
        if((v[0]<0)===(v[1<<j]<0))continue;
        const u=stride[(j+1)%3],w=stride[(j+2)%3],i=layer+k;
        const a=indices[i-u],b=indices[i-u-w],c=indices[i-w];
        if(v[0]<0)index.push(id,a,b,id,b,c);
        else index.push(id,c,b,id,b,a);
      }
    }
  }
  return {position:new Float32Array(position),index:new Uint32Array(index)};
}
export function volume({position:p,index}){
  let sum=0;
  for(let i=0;i<index.length;i+=3){
    const a=index[i]*3,b=index[i+1]*3,c=index[i+2]*3;
    sum+=p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1])+p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2])+p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c]);
  }
  return sum*1e6/6;
}
export function validateMesh(mesh){
  const {position:p,index}=mesh,n=p.length/3,open=new Set();
  if(!(volume(mesh)>0))throw Error('뒤집힌 형상');
  for(let k=0;k<index.length;k+=3){
    for(let j=0;j<3;j++){
      const a=index[k+j],b=index[k+(j+1)%3];
      if(a===b||a>=n||b>=n||open.has(a*n+b))throw Error('삼각형 방향 오류 · '+k/3);
      if(!open.delete(b*n+a))open.add(a*n+b);
    }
  }
  if(open.size)throw Error('닫히지 않은 벽');
  return true;
}

const cache=new WeakMap();
export function compileVessel(spec){
  if(!spec?.bounds||!spec.region||!spec.wall)throw Error('형상 정의 오류');
  if(cache.has(spec))return cache.get(spec);
  const ids=new Set();
  for(const p of spec.ports){
    if(ids.has(p.id)||!p.from||!p.to||p.from===p.to||!(p.radius>0)||Math.abs(Math.hypot(...p.normal)-1)>1e-5)throw Error('잘못된 출구 '+p.id);
    ids.add(p.id);
  }
  let grid;
  const layers=()=>grid??=sections(spec);
  const g={ports:spec.ports,revision:spec.revision||1,
    locate(point){
      const [x,y,z]=point.map(v=>v*1000),f=spec.wall(x,y,z);
      return Math.abs(f)<1e-7?'boundary':f<0?'solid':spec.region(x,y,z)||'outside';
    },
    get volumeMl(){return layers().total;},
    volumeAt:h=>layers().at(h*1000),
    level:ml=>layers().level(ml),
  };
  cache.set(spec,g);
  return g;
}
