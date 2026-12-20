// 목표 자세를 연속 이동으로 바꾸고 자동 따르기의 경유점을 관리한다.
import {model} from './geometry/compile.js';
import {extent,angular,aim} from './pose.js';
import {openings} from './ports.js';
import {minHeight,world,local,radius} from './vessels.js';

export function path(s,from,to){
  const a=s.cups[from], b=s.cups[1-from],sign=from?-1:1;
  const special=a.shape||b.shape;
  const h=special?Math.max(.17,b.y+extent(b)[4]+Math.hypot(a.H,a.R,a.R)+.012):Math.max(.15,b.y+b.H+a.H*.5+(a.type==='mug'?.075:a.R)+Math.max(.052,b.type==='mug'?.08:b.R+.007));
  let follow;
  let x=to?b.x-sign*(a.H+.027):a.x;
  let z=to?b.z:a.z;
  if(to&&special){
    const receive=b.shape?model(b.type).ports.find(p=>p.to==='outside'):null;
    const send=a.shape?model(a.type).ports.filter(p=>p.to==='outside'):null;
    if(b.shape&&!receive||a.shape&&!send?.length){s.block='닫힌 용기 · 내부 이동만 가능';return;}
    const [tx,,tz]=receive?world(b,...receive.center.map(v=>v*.001)):[b.x,0,b.z];
    const src=send?.find(p=>p.normal[0]*sign>.1)||send?.[0];
    // 90° 이후 입술이 뒤로 물러나는 만큼 이동하고 낙차에 따른 수평 여유를 둔다.
    const point=src?src.center.map(v=>v*.001):[sign*a.R,a.H,0];
    const landing=angle=>{
      const [u,v,w]=world({...a,x:0,y:0,z:0,a:sign*angle},...point);
      const speed=Math.sqrt(2*9.81*Math.max(.005,a.R*.25));
      const time=Math.sqrt(2*Math.max(0,h+v-b.y-b.H)/9.81);
      const drift=Math.min(.075,speed*time*Math.sin(angle));
      return {...a,x:tx-u-sign*drift,y:h,z:tz-w,a:sign*angle};
    };
    follow=[landing(1.57),landing(2.06),landing(a.shape?2.64:2.2)];
    x=follow[0].x;z=follow[0].z;
  }
  // 자동 경로에서는 급수를 끄고 노즐을 작업 영역에서 치운다.
  s.pour=false;
  s.action={from,start:s.time,home:to?{...a}:null,points:[
    {...a,y:h,a:0},{...a,x,z,y:h,a:0},...(follow||[{...a,x,z,y:h,a:sign*(to?2.03:2.75)}])
  ]};
}
function overlaps(a,b){
  if(a.shape||b.shape||a.rx||a.ry||b.rx||b.ry){
    const A=extent(a),B=extent(b);
    return ['x','y','z'].every((k,i)=>a[k]+A[i]<b[k]+B[i+3]+.001&&b[k]+B[i]<a[k]+A[i+3]+.001);
  }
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
    const {rx,ry,a,done}=aim(c,t,dt*(s.action?.speed??1));
    const p={...c,x:c.x+x*f,y:c.y+y*f,z:c.z+z*f,a,rx,ry};
    p.y=Math.max(p.y,minHeight(p,a));
    if(s.cups[1-i]&&overlaps(p,s.cups[1-i])){
      s.obstacle=true;s.blockedUntil=s.time+.4;s.action=null;
      s.targets[i]={...c};
      c.u=c.v=c.w=c.omega=0;c.spin=[0,0,0];
      continue;
    }
    const spin=angular(c,p,dt);
    Object.assign(c,p,{spin,u:(p.x-c.x)/dt,v:(p.y-c.y)/dt,w:(p.z-c.z)/dt,omega:-spin[2]});
    if(s.action?.from===i&&f===1&&done){
      s.action.points.shift();
      if(!s.action.points.length){
        if(s.action.hold==null)s.action.hold=s.time;
        if(s.time-s.action.hold<(s.action.duration??.35))s.action.points.push(t);
        else if(s.action.home){
          const home=s.action.home;
          s.action.home=null;
          s.action.points.push({...c,a:0},{...home,y:c.y},home);
        }else s.action=null;
      }
    }
  }
}

// 첫 유출 시험은 회전 시작을 가로지른 구간의 평균 각속도를 쓴다.
export function tiltTrial(s,rate,dt){
  const c=s.cups[0];
  const start=s.rotationStart??1;
  const previous=c.a;
  c.a=Math.max(0,s.time+dt-start)*rate*Math.PI/180;
  c.omega=(c.a-previous)/dt;
  c.spin=[0,0,-c.omega];s.targets[0].a=c.a;
}

export function landing(target,point,velocity,g,r){
  let first=null;
  for(const port of openings(target)){
    const center=world(target,...port.center.map(x=>x*.001));
    const n=world(target,...port.normal).map((x,k)=>x-[target.x,target.y,target.z][k]);
    const dot=a=>a.reduce((sum,x,k)=>sum+x*n[k],0);
    const a=-.5*g*n[1],b=dot(velocity),c=dot(point.map((x,k)=>x-center[k]));
    const delta=b*b-4*a*c;
    if(delta<0)continue;
    const t=Math.abs(a)<1e-10?-c/b:(-b-Math.sqrt(delta))/(2*a);
    if(!(t>0&&Number.isFinite(t)&&b+2*a*t<0)||first&&first.time<=t)continue;
    const position=point.map((x,k)=>x+velocity[k]*t-(k===1?.5*g*t*t:0));
    const [x,y,z]=local(target,...position);
    const offset=position.map((v,k)=>v-center[k]);
    let inside;
    if(target.shape){
      inside=Math.hypot(...offset)+r<=port.radius*.001;
      if(port.inside)inside&&=port.inside(x*1000,y*1000,z*1000);
    }else inside=Math.hypot(x,z)+r<=radius(target,y,Math.atan2(z,x));
    first={time:t,port:port.id,position,offset,inside};
  }
  return first;
}
