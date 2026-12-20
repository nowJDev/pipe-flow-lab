// 로컬 mm 궤적과 유한 단면의 교차를 시간순으로 확정한다.
import {model} from './geometry/compile.js';
import {lip,radius,world} from './vessels.js';
import {wallVelocity} from './boundaries.js';

export function openings(c){
  if(c.shape)return model(c.type).ports.filter(p=>p.to==='outside');
  return [{id:'rim',from:'cup',to:'outside',center:[0,c.H*1000,0],normal:[0,1,0],
    height:(x,z)=>1000*lip(c,Math.atan2(z,x)),
    inside:(x,y,z)=>Math.hypot(x,z)<=1000*radius(c,y/1000,Math.atan2(z,x))}];
}
function side(p,a){
  if(p.height)return a[1]-p.height(a[0],a[2]);
  const n=p.normal,c=p.center;
  return (a[0]-c[0])*n[0]+(a[1]-c[1])*n[1]+(a[2]-c[2])*n[2];
}
export function crossings(ports,a,b){
  const list=[],seen=new Set();
  for(const port of ports){
    if(seen.has(port.id))continue;
    const f=side(port,a),g=side(port,b);
    if((f<0)===(g<0))continue;
    const t=f/(f-g),q=a.map((v,k)=>v+t*(b[k]-v));
    if(port.inside?!port.inside(...q):q.reduce((s,v,k)=>s+(v-port.center[k])**2,0)>port.radius**2)continue;
    seen.add(port.id);
    list.push({port,t,direction:g>f?1:-1});
  }
  return list.sort((a,b)=>a.t-b.t);
}
export function track(item,ports,b,tolerance,time,cup){
  const hits=item.point?crossings(ports,item.point,b):[],confirmed=[];
  for(const hit of hits){
    const pending=item.pending??=new Map();
    const id=hit.port.id;
    if(pending.get(id)?.direction===-hit.direction)pending.delete(id);
    else {
      const {inside,height,...port}=hit.port;
      const event={...hit,port,time:item.time+hit.t*(time-item.time)};
      if(cup){
        const position=world(cup,...b.map(v=>v/1000)),dt=time-item.time;
        event.position=position.map((v,k)=>item.position[k]+hit.t*(v-item.position[k]));
        const wall=wallVelocity(cup,...event.position);
        event.velocity=position.map((v,k)=>dt?(v-item.position[k])/dt:0);
        event.relative=event.velocity.map((v,k)=>v-wall[k]);
      }
      pending.set(id,event);
    }
  }
  if(item.pending)for(const [id,hit] of item.pending){
    const d=side(ports.find(p=>p.id===id)??hit.port,b)*hit.direction;
    if(d>=tolerance){
      const duplicate=hit.port.to==='outside'&&confirmed.some(e=>e.port.to==='outside'&&
        e.direction===hit.direction&&Math.abs(e.time-hit.time)<1e-10);
      if(!duplicate)confirmed.push(hit);
      item.pending.delete(id);
    }
    else if(d<=-tolerance)item.pending.delete(id);
  }
  if(cup)item.position=world(cup,...b.map(v=>v/1000));
  item.point=b;item.time=time;
  return confirmed;
}
export function observe(inv,cup,id,spec,q,d,time,unit,pose){
  const items=inv.tracks[cup],item=items.get(id)||{};
  if(!items.has(id))items.set(id,item);
  // 두 끝이 확장한 용기 경계 상자의 같은 면 밖이면 선분도 내부 단면에 닿지 않는다.
  // 확정 대기 중인 사건과 출구 이력은 반드시 원래 경로에서 처리한다.
  const b=spec.bounds,p=item.point??q;
  if(b&&!item.zone&&!item.pending?.size&&!item.exitPending){
    for(let k=0;k<3;k++){
      if(Math.max(p[k],q[k])<b[k]-10||Math.min(p[k],q[k])>b[k+3]+10){
        if(pose)item.position=world(pose,...q.map(v=>v/1000));
        item.point=q;item.time=time;item.zone='';item.exitPending=false;
        return {zone:'',exited:false};
      }
    }
  }
  const zone=spec.region(...q);
  let exited=false;
  for(const hit of track(item,spec.ports,q,d*250,time,pose)){
    const {port,direction}=hit;
    const key=(cup?'B.':'A.')+port.id;
    const flux=inv.flux[key]??={positive:0,negative:0,window:[],first:hit.time};
    flux[direction>0?'positive':'negative']+=unit;
    flux.window.push([hit.time,direction]);
    if(pose){
      (inv.portEvents??=[]).push({key,id,time:hit.time,position:hit.position,velocity:hit.velocity,
        relative:hit.relative,signedMl:unit*direction,external:port.to==='outside'});
    }
    if(inv.paths){
      if(!inv.paths.has(id))inv.paths.set(id,[]);
      inv.paths.get(id).push([key,direction,time]);
    }
    if(port.to==='outside')item.exitPending=direction>0;
  }
  // 내부 통로와 출구를 함께 건너면 두 교차가 서로 다른 스텝에서 확정될 수 있다.
  if(!item.pending?.size){
    exited=!!item.exitPending&&!zone;
    item.zone=zone;
    item.exitPending=false;
  }
  return {zone:item.zone,exited};
}
export function flows(inv,time,unit){
  const result={};
  for(const [id,f] of Object.entries(inv.flux)){
    f.window=f.window.filter(([t])=>time-t<=.25);
    const rate=sign=>time?f.window.filter(([,d])=>d===sign).length*unit/Math.min(time,.25):null;
    const out=rate(1),incoming=rate(-1);
    result[id]={positive:f.positive,negative:f.negative,out,in:incoming,first:f.first,
      net:out==null?null:out-incoming,netMl:f.positive-f.negative};
  }
  return result;
}
