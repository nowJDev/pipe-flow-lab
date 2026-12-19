// 목표 자세를 연속 이동으로 바꾸고 자동 따르기의 경유점을 관리한다.
import {minHeight,world} from './vessels.js';

export function path(s,from,to){
  const a=s.cups[from], b=s.cups[1-from],sign=from?-1:1;
  const h=Math.max(.15,b.y+b.H+a.H*.5+(a.type==='mug'?.075:a.R)+Math.max(.052,b.type==='mug'?.08:b.R+.007));
  const x=to?b.x-sign*(a.H+.027):a.x;
  const z=to?b.z:a.z;
  s.action={from,start:s.time,home:to?{...a,a:0}:null,points:[
    {...a,y:h,a:0},{...a,x,z,y:h,a:0},{...a,x,z,y:h,a:sign*(to?2.03:2.75)}
  ]};
}
function overlaps(a,b){
  // 축 선분을 등분한 바깥 구로 근접을 보수적으로 제한한다.
  const bound=c=>c.type==='mug'?.075:c.type==='square'?.047:c.type==='beaker'?.045:c.R+.002;
  const r=(bound(a)+bound(b)+.002)**2;
  for(let i=0;i<=6;i++){
    const [x,y,z]=world(a,0,i*a.H/6,0);
    const u=(x-b.x)*Math.sin(b.a)+(y-b.y)*Math.cos(b.a);
    const [X,Y,Z]=world(b,0,Math.max(0,Math.min(b.H,u)),0);
    if((x-X)**2+(y-Y)**2+(z-Z)**2<r)return true;
  }
  return false;
}
export function advance(s,dt){
  if(s.action)s.targets[s.action.from]=s.action.points[0];
  if(s.time>=s.blockedUntil)s.obstacle=false;
  s.obstacle??=false;
  for(const [i,c] of s.cups.entries()){
    const t=s.targets[i];
    const x=t.x-c.x,y=t.y-c.y,z=t.z-c.z;
    const f=Math.min(1,.24*dt/(Math.hypot(x,y,z)||1e-10));
    const a=c.a+Math.max(-2.3*dt,Math.min(2.3*dt,t.a-c.a));
    const p={...c,x:c.x+x*f,y:Math.max(c.y+y*f,minHeight(c,a)),z:c.z+z*f,a};
    if(s.cups[1-i]&&overlaps(p,s.cups[1-i])){
      s.obstacle=true;s.blockedUntil=s.time+.4;s.action=null;
      s.targets[i]={...c};
      c.u=c.v=c.w=c.omega=0;
      continue;
    }
    Object.assign(c,p,{u:(p.x-c.x)/dt,v:(p.y-c.y)/dt,w:(p.z-c.z)/dt,omega:(p.a-c.a)/dt});
    if(s.action?.from===i&&f===1&&Math.abs(a-t.a)<1e-8){
      s.action.points.shift();
      if(!s.action.points.length){
        if(s.action.hold==null)s.action.hold=s.time;
        if(s.time-s.action.hold<.35)s.action.points.push(t);
        else if(s.action.home){
          const home=s.action.home;
          s.action.home=null;
          s.action.points.push({...c,a:0},{...home,y:c.y},home);
        }else s.action=null;
      }
    }
  }
}
