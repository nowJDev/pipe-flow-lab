// 같은 승인 입자에서 자유 낙하 구간의 정사영 행 공백을 비교한다.
import {buildSurface} from '../src/simulation/liquid/mesh.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
import assert from 'node:assert/strict';
import {experiment,cpuAdvance,snapshot} from '../src/simulation/liquid/engine.js';
import {measure} from '../src/simulation/liquid/inventory.js';
import {updateClasses} from '../src/simulation/liquid/classification.js';
import {ellipsoid,freeJet,principalJet,maskStats,levelStats} from '../src/simulation/liquid/optics.js';
import {homes} from '../src/simulation/liquid/controls.js';

const cups=homes(['glass','beaker']);
const s=experiment({cups,d:.005,capacity:3000,mode:'realtime',model:'pbf',fill:0,height:.17,nozzle:cups[0].x,rate:50});
s.pour=true;
const [,top,bottom]=freeJet(s),rows=Math.floor((top-bottom)*1000);
function gaps(candidate){
  const covered=new Uint8Array(rows),width=80;
  const views=[0,2].map(axis=>({axis,mask:new Uint32Array(rows*width),
    depth:new Float64Array(rows*width).fill(-Infinity)}));
  for(let i=0;i<s.n;i++){
    const offsets=[];
    const jet=s.classes[i].value===1;
    if(candidate&&jet&&s.y[i]>bottom){
      for(let j=0;j<s.n;j++){
        if(j===i||s.stream[i]!==s.stream[j]||s.classes[j].value!==1||s.y[j]<=bottom)continue;
        const v=[s.x[j]-s.x[i],s.y[j]-s.y[i],s.z[j]-s.z[i]];
        if(Math.hypot(...v)<=2*s.d)offsets.push(v);
      }
    }
    const e=candidate&&jet&&s.y[i]>bottom?principalJet(offsets,s.d):
      ellipsoid(jet?[s.u[i],s.v[i],s.w[i]]:[0,0,0],s.d);
    const r=Math.sqrt(e.short**2+(e.long**2-e.short**2)*e.axis[1]**2);
    const y=s.y[i]-bottom;
    // 1 mm 정사영 픽셀과 타원체의 앞 교점에서만 급수 ID를 갱신한다.
    const a=e.stretch,k=1/(a*a)-a,unit=.84*s.d;
    const point=[s.x[i]-s.nozzle,y,s.z[i]];
    for(const {axis,mask,depth} of views){
      const x=point[axis],z=point[2-axis],normal=e.axis[2-axis];
      const A=a+k*normal*normal;
      const start=Math.max(0,Math.floor((x-e.long)*1000+width/2));
      const end=Math.min(width,Math.ceil((x+e.long)*1000+width/2));
      for(let j=Math.max(0,Math.floor((y-r)*1000));j<Math.min(rows,Math.ceil((y+r)*1000));j++){
        for(let l=start;l<end;l++){
          const u=((l+.5-width/2)*.001-x)/unit,v=((j+.5)*.001-y)/unit;
          const t=e.axis[axis]*u+e.axis[1]*v,B=k*t*normal,C=a*(u*u+v*v)+k*t*t-1;
          if(B*B<=A*C)continue;
          const front=z+unit*(Math.sqrt(B*B-A*C)-B)/A,id=l+j*width;
          if(front>depth[id]){mask[id]=s.stream[i]+1;depth[id]=front;}
        }
      }
    }
    for(let j=0;j<rows;j++)if(Math.abs(y-(j+.5)*.001)<=r)covered[j]=1;
  }
  let gap=0,longest=0,empty=0;
  for(const value of covered){
    if(value)gap=0;else{gap++;empty++;}
    longest=Math.max(longest,gap);
  }
  return {empty,longest,views:views.map(({mask})=>maskStats(mask,width))};
}
function step(until){
  while(until-s.time>=1e-6){
    const dt=cpuAdvance(s,until-s.time);
    if(!dt||!s.pour)throw Error(s.block||'급수 정지');
    measure(s);updateClasses(s,dt);
  }
}
while(!s.inv.counts[1]&&s.time<1)step(s.time+.001);
if(!s.inv.counts[1])throw Error('용기 도달 미관측');
const arrival=s.time;
const results=[false,true].map(candidate=>({candidate,empty:0,longest:0,views:['front','side'].map(view=>({
  view,empty:0,longest:0,maxComponents:0,disconnectedFrames:0,
}))}));
for(let i=20;i<=50;i++){
  step(arrival+i*.01);
  for(const result of results){
    const {empty,longest,views}=gaps(result.candidate);
    views.forEach((stats,k)=>{
      const v=result.views[k];
      v.empty+=stats.empty;v.longest=Math.max(v.longest,stats.longest);
      v.maxComponents=Math.max(v.maxComponents,stats.components);
      v.disconnectedFrames+=Number(stats.components>1);
      v.gapFraction=v.empty/(31*rows);
    });
    result.empty+=empty;result.longest=Math.max(longest,result.longest);
  }
}
const cup=vessel('glass'),pool=experiment({cups:[cup],d:.005,capacity:1500,model:'pbf',fill:150});
for(let i=0;i<120;i++){cpuAdvance(pool);measure(pool);}
const sample=()=>snapshot(pool,new ArrayBuffer(pool.n*48));
const before=sample(),original=before.buffer.slice(0);
const meshes=[32,64,96,0].map(resolution=>{
  const mesh=buildSurface(before,{cup},resolution);
  assert.deepEqual(before.buffer,original);
  const after=sample();
  assert.deepEqual(after.buffer,original);
  assert.equal(after.step,before.step);
  return {resolution,audit:mesh.audit,triangles:mesh.triangles,reason:mesh.reason,level:levelStats(mesh,cup,before.totals.a)};
});
console.log(JSON.stringify({arrival,frames:31,rows,results,meshes,poolTime:pool.time,path:'CPU orthographic',finalCanvas:false}));
