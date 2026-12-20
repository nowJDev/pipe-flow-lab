// 로컬 mm 궤적과 유한 단면의 교차를 시간순으로 확정한다.
function side(p,a){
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
export function track(item,ports,b,tolerance,time){
  const hits=item.point?crossings(ports,item.point,b):[],confirmed=[];
  for(const hit of hits){
    const pending=item.pending??=new Map();
    const id=hit.port.id;
    if(pending.get(id)?.direction===-hit.direction)pending.delete(id);
    else {
      const {inside,...port}=hit.port;
      pending.set(id,{...hit,port,time:item.time+hit.t*(time-item.time)});
    }
  }
  if(item.pending)for(const [id,hit] of item.pending){
    const d=side(hit.port,b)*hit.direction;
    if(d>=tolerance){confirmed.push(hit);item.pending.delete(id);}
    else if(d<=-tolerance)item.pending.delete(id);
  }
  item.point=b;item.time=time;
  return confirmed;
}
export function observe(inv,cup,id,spec,q,d,time,unit){
  const items=inv.tracks[cup],item=items.get(id)||{};
  if(!items.has(id))items.set(id,item);
  const zone=spec.region(...q);
  let exited=false;
  for(const hit of track(item,spec.ports,q,d*250,time)){
    const {port,direction}=hit;
    const key=(cup?'B.':'A.')+port.id;
    const flux=inv.flux[key]??={positive:0,negative:0,window:[],first:hit.time};
    flux[direction>0?'positive':'negative']+=unit;
    flux.window.push([hit.time,direction]);
    if(inv.paths){
      if(!inv.paths.has(id))inv.paths.set(id,[]);
      inv.paths.get(id).push([key,direction,time]);
    }
    if(port.to==='outside'&&direction>0)exited=true;
  }
  if(!item.pending?.size)item.zone=zone;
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
