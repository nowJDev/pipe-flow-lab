// 물리 스텝 경계에서만 입력을 적용하고 승인된 상태를 표본으로 내보낸다.
import {isTank,tank,stepTwo,summary,phaseStep} from './phases.js';
import {stepDF} from './dfsph.js';
import {measure,drain,totals} from './inventory.js';
import {materials} from './materials.js';
import {particles,timeStep} from './particles.js';
import {fill,emit} from './emitter.js';
import {project} from './boundaries.js';
import {advance,path} from './motion.js';
import {stepPBF} from './pbf.js';

export function experiment(spec){
  const s=Object.assign(particles(spec.capacity,spec.d),spec,{
    smooth:spec.smooth??.18,targets:structuredClone(spec.cups),remainder:0,created:0,drained:0,pour:false,lastSeq:0,
  });
  s.material=materials[spec.fluid??'water'];
  if(isTank(spec.model)){tank(s);return s;}
  if(s.cups.length)fill(s,spec.fill);
  else s.initial=0;
  measure(s);
  project(s);
  return s;
}
export function control(s,m){
  if(s.box||m.seq<=s.lastSeq)return;
  s.lastSeq=m.seq;
  if(m.drain)drain(s);
  if(m.inlet)Object.assign(s,m.inlet,{block:''});
  if(m.pose){s.action=null;s.targets[m.id]=m.pose;}
  if(m.action){
    if(m.action==='stop'){s.action=null;s.targets=structuredClone(s.cups);}
    else path(s,m.id,m.action==='transfer');
  }
}
export function prepare(s,factor=1){
  if(s.box)return phaseStep(s);
  const moving=s.cups.some((c,i)=>['x','y','z','a','rx','ry'].some(k=>Math.abs((c[k]||0)-(s.targets[i][k]||0))>1e-8));
  const jet=s.pour?s.rate*1e-6/(Math.PI*.008**2):0;
  const dt=factor*Math.min(jet?.25*s.d/jet:Infinity,timeStep(s,moving||s.action ? .68:0),
    s.model==='dfsph'&&s.sigma>0?.2*Math.sqrt(s.material.density*s.d**3/s.sigma):Infinity,
    s.model==='dfsph'?.125*s.d*s.d*s.material.density/s.material.mu:Infinity);
  advance(s,dt);
  emit(s,dt);
  return dt;
}
export function cpuStep(s,dt){
  if(s.box)stepTwo(s,dt);
  else if(s.model==='dfsph')stepDF(s,dt,project);
  else stepPBF(s,dt,project);
}
export function snapshot(s,buffer){
  const out=new Float32Array(buffer);
  for(let i=0;i<s.n;i++){
    const k=i*6;
    out[k]=s.x[i];out[k+1]=s.y[i];out[k+2]=s.z[i];
    out[k+3]=Math.sqrt(s.u[i]**2+s.v[i]**2+s.w[i]**2);out[k+4]=s.rho[i];out[k+5]=s.phase[i];
  }
  const {n,d,step,time,cups,nozzle,height,pour,rate,unit,maxSpeed,compression,created,initial,
    block,obstacle,shortfall,lastSeq,unsent,action,backend,reason,model}=s;
  return {multi:s.box?summary(s):null,gas:s.gas,cap:s.cap,df:s.df,totals:s.box?{}:totals(s),material:s.material,buffer,n,d,step,time,cups,nozzle,height,pour,rate,unit,maxSpeed,compression,created,initial,
    block,obstacle,shortfall,lastSeq,unsent,active:action?.from,backend,reason,model};
}
