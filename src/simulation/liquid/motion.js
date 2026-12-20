// 목표 자세를 연속 이동으로 바꾸고 자동 따르기의 경유점을 관리한다.
import {beginPour,sampleDue,regulate,holdForWater} from './pour-control.js';
import {pourGuide} from './guide.js';
import {model} from './geometry/compile.js';
import {bounds,extent,angular,aim} from './pose.js';
import {sweep,wallVelocity} from './boundaries.js';
import {openings} from './ports.js';
import {minHeight,world,local,radius} from './vessels.js';

// 입술에서 비커까지의 수평 여유(m). 떨어지는 방향과 속도가 다른 형상은
// 출구별 낙점 시험으로 정한 초기값을 쓴다. 실제 이송량은 입자 적분으로만 결정한다.
const rimLead={boot:.055,horn:.07,banana:.018,ring:.042,maze:.029,twin:.038,
  honeycomb:.045,skull:.04,duck:.02};

function outletPath(a,b,h,tx,tz,send,guide,particles){
  const high={...a,y:h,a:0,rx:0,ry:0};
  if(a.type==='spiral'){
    // 수조의 왼쪽 통로로 모은 뒤 반대편 목을 수직으로 세워 배출한다.
    const over={...high,x:tx+send[0].center[0]/1000,z:tz};
    // 한쪽으로 평평한 관 입구에도 아래쪽 나선 방향으로 중력 성분을 남긴다.
    // 넓게 분산된 특수 입구는 수직 낙하를 유지한다. 배수형은 복귀 우회 시간도 확보한다.
    const roll=!b.shape||openings(b)[0].radius<=10;
    const extended=roll||guide?.top>=.14;
    return {points:[high,over,{...over,a:-Math.PI,rx:roll ? .12 : 0}],
      duration:extended&&b.type!=='bottle' ? 1.98 : 1.78};
  }
  // 출구가 한쪽뿐인 컵은 상대 컵이 있는 방향과 무관하게 막힌 쪽을 들어 올린다.
  const sign=['boot','horn','dumbbell'].includes(a.type)?-1:1;
  const spout=send.find(p=>p.normal[0]>.1);
  const point=(spout??send[0]).center.map(v=>v*.001);
  if(a.type==='heart')point[2]=-.016; // 두 원호 중 가장 낮아지는 끝점.
  if(a.type==='skull')point[2]=-.008;
  if(spout&&!guide)high.y=b.y+extent(b)[4]+Math.hypot(a.H,a.R)+.006;
  const lead=rimLead[a.type]??(spout?0:.027);
  const landing=angle=>{
    const tilt=sign*angle;
    const [u,,w]=world({...high,x:0,z:0,a:tilt},...point);
    return {...high,x:tx-u-lead*Math.sin(tilt),z:tz-w,a:tilt};
  };
  const side=landing(1.57);
  const ready={...side,a:0,x:Math.max(-.27-a.bounds[0],Math.min(side.x,.27-a.bounds[3]))};
  // 용의 목은 26 mm 높아지며 14 mm 뒤로 굽는다. 그 구간까지 내리막이 되는 각도에서 배출한다.
  const tilt=a.type==='dragon'?Math.PI/2+Math.atan2(14,26)+.22:a.type==='duck'?2.54:2.06;
  const points=[high,ready,side,landing(tilt)];
  // 주둥이가 아래를 향하면 고정한다. 입구가 위에 있는 컵만 뒤집는다.
  if(a.type==='wateringCan'){
    // 분사판의 위아래에 고이는 물을 빼도록 수평 전후로 가볍게 흔든다.
    // 원래 주둥이 위치 근처에서 회전해야 손잡이 쪽 입구로 물이 튀지 않는다.
    const pivot={...side,x:side.x+.014};
    points.splice(2,2,...[1.57,1.88,1.38,1.82,1.32,1.7,1.45].map(a=>({...pivot,a})));
    return {points,duration:.55,speed:.68};
  }
  if(a.type==='teapot'){
    // 수평에서 주둥이가 아래를 향한다. 주둥이 속 잔량이 빠지기 전 본체를 되돌리지 않는다.
    points.splice(2,2,...[1.57,1.9,1.4,1.72,1.52].map(a=>({...side,a})));
    return {points,duration:.75,speed:.78};
  }
  // 극소량은 뒤따르는 물의 힘이 작아 굽은 목을 한 차례 더 기울여 배출한다.
  if(a.type==='dragon'&&particles<8)points.push(landing(2.6),landing(tilt));
  if(spout)return {points,duration:.8};
  points.push(landing(2.64),landing(Math.PI));
  // 긴 곡면과 여러 격실은 미세 입자용 집수부 위에서 회전할 때 옆으로 튀는 속도를 줄인다.
  const slow=guide?.top>=.14&&(a.type==='horn'||a.type==='maze');
  return {points,speed:slow ? .9 : 1};
}

export function path(s,from,to){
  const a=s.cups[from],b=s.cups[1-from];
  const feedback=beginPour(s,from,to);
  // 페트병 목에 따를 때 머그컵의 손잡이 쪽으로 물이 타고 내려가지 않게 반대편 입술을 쓴다.
  const sign=from&&!(to&&a.type==='mug'&&b.type==='bottle')?-1:1;
  const special=a.shape||b.shape;
  const invert=to&&a.type==='bottle'&&!special;
  let h=invert?b.y+b.H+a.H+a.R+.054:
    special?Math.max(.17,b.y+extent(b)[4]+Math.hypot(a.H,a.R,a.R)+.012):Math.max(.15,b.y+b.H+a.H*.5+(a.type==='mug'?.075:a.R)+Math.max(.052,b.type==='mug'?.08:b.R+.007));
  if(to&&!special&&(a.type==='square'||b.type==='mug')){
    // 손잡이와 사각 모서리에 사용하는 바깥 구의 합만큼 최고점을 추가 확보한다.
    const bound=c=>c.type==='mug'?.075:c.type==='square'?.047:c.R+.002;
    h=Math.max(h,b.y+b.H+a.H+bound(a)+bound(b)+.005);
  }
  let follow,guide;
  // 유리컵 → 비커의 5 mm 실측 두 지점 사이에서 수평 여유를 보간한다.
  // 총 생성량에는 공중과 받침대의 물도 있으므로 현재 출발 컵의 승인 수량만 쓴다.
  const ml=(s.inv?.counts?.[from+1]??0)*(s.unit??0);
  const fraction=a.type==='glass'&&b.type==='beaker'&&s.d===.005?
    Math.max(0,Math.min(1,(ml-60)/90)):0;
  // 높아진 출발점과 좁은 병목에서 측정한 입술별 추가 비행 거리(m).
  const extra=b.type==='mug'?{paper:.030,tall:.045,mug:.050,square:.036}:
    b.type==='bottle'?{mug:.025,tall:.010,square:.017}:{square:.020};
  const lead=.027+.015*fraction+(extra[a.type]??0);
  let x=to?b.x-sign*(a.H+lead):a.x;
  let z=to?b.z:a.z;
  if(invert){
    // 병 어깨에 고인 물을 비우도록 목을 끝까지 뒤집고, 입구가 물러나는 거리만큼 전진한다.
    follow=[{...a,x,z,y:h,a:sign*2.03},...[2.45,2.87,Math.PI].map(angle=>({
      ...a,x:b.x-sign*((a.H+.025)*Math.sin(angle)+.018),z,y:h,a:sign*angle,
    }))];
  }
  // 좁은 목과 손잡이 쪽은 일반 컵끼리도 받침 깔때기를 사용한다.
  const rim=b.profile?.at(-1)[1]??b.R;
  const narrow=rim<.02;
  const collect=narrow||a.type==='mug'||b.type==='mug'||a.type==='bottle';
  if(to&&(special||collect)){
    const receive=b.shape?model(b.type).ports.find(p=>p.to==='outside'):null;
    const send=a.shape?model(a.type).ports.filter(p=>p.to==='outside'):null;
    if(b.shape&&!receive||a.shape&&!send?.length){s.block='닫힌 용기 · 내부 이동만 가능';return;}
    const [tx,ty,tz]=receive?world(b,...receive.center.map(v=>v*.001)):[b.x,b.y+b.H,b.z];
    const target=s.targets?.[1-from];
    const stationary=!target||['x','y','z','a','rx','ry'].every(k=>(target[k]||0)===(b[k]||0));
    guide=stationary?pourGuide(a,b,tx,ty,tz,ml,s.d):null;
    if(guide)h=Math.max(h,guide.y+guide.height+Math.hypot(a.H,a.type==='mug'?.075:a.R)+.008);
    if(!special&&guide){
      h=Math.max(h,b.y+b.H+a.H+outer(a)+outer(b)+.008);
    }
    if(send){
      s.pour=false;
      s.action={from,feedback,start:s.time,home:{...a},guide,...outletPath(a,b,h,tx,tz,send,guide,s.inv?.counts?.[from+1])};
      return;
    }
    // 90° 이후 입술이 뒤로 물러나는 만큼 이동하고 낙차에 따른 수평 여유를 둔다.
    const point=[sign*a.profile.at(-1)[1],a.H,0];
    const head=ml*1e-6/(Math.PI*a.R*a.R);
    const landing=angle=>{
      const [u,v,w]=world({...a,x:0,y:0,z:0,a:sign*angle},...point);
      const speed=Math.sqrt(2*9.81*Math.max(.005,a.R*.25,Math.min(.022,head)));
      const time=Math.sqrt(2*Math.max(0,h+v-(guide?guide.y+guide.height:b.y+b.H))/9.81);
      const drift=Math.min(.075,speed*time*Math.sin(angle));
      return {...a,x:tx-u-sign*drift,y:h,z:tz-w,a:sign*angle};
    };
    follow=[landing(1.57),landing(2.06),landing(2.2)];
    // 바닥에 한 층의 입자가 모일 때는 수평이 되기 전부터 입술을 따라 이동한다.
    if(a.type==='mug'&&!special&&head>=s.d/2&&head<s.d)follow.unshift(landing(1.15));
    if(a.type==='bottle'||a.type==='mug')follow.push(landing(2.6),landing(Math.PI));
    x=follow[0].x;z=follow[0].z;
  }
  const align={...a,x,z,y:h,a:0};
  if(to&&!special&&!guide&&a.type==='square'){
    // 수평 변을 따라 두 줄로 갈라지는 물을 한 모서리에 모은다.
    align.ry=sign*Math.PI/4;
    follow=[{...align,a:sign*2.03}];
  }
  // 자동 경로에서는 급수를 끄고 노즐을 작업 영역에서 치운다.
  s.pour=false;
  // 가이드 입구가 중앙 한 칸으로 모일 때는 재고 비율에 맞춰 회전 속도를 먼저 낮춘다.
  const speed=guide&&feedback?.load>1.5?Math.max(.65,1.5/feedback.load):
    guide&&narrow ? Math.max(.72,1-ml/250) : 1;
  s.action={from,feedback,guide,speed,start:s.time,home:to?{...a}:null,points:[
    {...a,y:h,a:0},align,...(follow||[{...a,x,z,y:h,a:sign*(to?2.03:2.75)}])
  ]};
}
function outer(c){
  if(c.type==='mug')return .075;
  if(c.type==='square')return .047;
  if(c.type==='beaker')return .045;
  return c.R+.002;
}
function overlaps(a,b){
  if(a.shape||b.shape||a.rx||a.ry||b.rx||b.ry){
    const A=extent(a),B=extent(b);
    return ['x','y','z'].every((k,i)=>a[k]+A[i]<b[k]+B[i+3]+.001&&b[k]+B[i]<a[k]+A[i+3]+.001);
  }
  // 축 선분을 등분한 바깥 구로 근접을 보수적으로 제한한다.
  const r=(outer(a)+outer(b)+.002)**2;
  for(let i=0;i<=6;i++){
    const [x,y,z]=world(a,0,i*a.H/6,0);
    const u=(x-b.x)*Math.sin(b.a)+(y-b.y)*Math.cos(b.a);
    const [X,Y,Z]=world(b,0,Math.max(0,Math.min(b.H,u)),0);
    if((x-X)**2+(y-Y)**2+(z-Z)**2<r)return true;
  }
  return false;
}
export function advance(s,dt){
  if(s.action){
    const action=s.action;
    regulate(s,action);
    const current=s.cups[action.from];
    if(action.home&&action.shortfall)action.points=[{...current}];
    const hold=action.home&&action.feedback?.paused&&!action.shortfall&&action.hold==null&&
      Math.abs(action.points[0].a)>Math.abs(current.a);
    s.targets[action.from]=hold?{...current}:action.points[0];
    if(action.guide&&(!action.home&&action.points.length<2||s.cups[action.from].y<action.guide.y+action.guide.height)){
      if(action.home)action.pendingGuide=action.guide;
      action.guide=null;
    }
    if(action.pendingGuide&&s.cups[action.from].y>=action.pendingGuide.y+action.pendingGuide.height+s.cups[action.from].base+.002){
      action.guide=action.pendingGuide;
      action.pendingGuide=null;
    }
  }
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
    if(s.action?.from===i&&s.action.points[0]===t&&f===1&&done){
      s.action.points.shift();
      if(!s.action.points.length){
        if(s.action.hold==null)s.action.hold=s.time;
        if(holdForWater(s,s.action,c))s.action.points.push(t);
        else if(s.action.home){
          const home=s.action.home;
          s.action.home=null;
          const clear=s.action.guide;
          const upright={...c,a:0,rx:0,ry:0};
          if(clear){
            // 세운 뒤 입구보다 충분히 높은 위치까지 대각선으로 복귀한다.
            const y=Math.min(c.y,Math.max(clear.y+clear.height,s.cups[1-i].y+extent(s.cups[1-i])[4])+home.base+.01);
            if(s.cups[1-i].type==='funnel'){
              // 배수된 입자를 수직으로 누르지 않고 가장자리에서 내려와 받침면을 따라 민다.
              const z=home.z>0?home.z-.072:home.z+.072;
              s.action.points.push(upright,{...home,y,z},{...home,z},home);
            }else s.action.points.push(upright,{...home,y},home);
          }else s.action.points.push(upright,{...home,y:c.y},home);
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

// 같은 평면의 여러 입구에서는 실제 입자 단면이 들어가는 칸을 우선한다.
export function preferHit(first,hit){
  return !first||hit.time<first.time-1e-7||Math.abs(hit.time-first.time)<=1e-7&&hit.inside&&!first.inside;
}
export function portHit(target,port,position,r,time){
  const center=world(target,...port.center.map(x=>x*.001));
  const [x,y,z]=local(target,...position);
  const offset=position.map((v,k)=>v-center[k]);
  let inside;
  if(target.shape){
    inside=Math.hypot(...offset)+r<=port.radius*.001;
    if(inside&&port.inside){
      inside=port.inside(x*1000,y*1000,z*1000);
      // 수평 비원형 입구의 반경 검사에는 정육각형의 법선 6개와 그 사이를 쓴다.
      if(Math.abs(port.normal[1])>.999)for(let i=0;inside&&i<12;i++){
        const angle=i*Math.PI/6;
        inside=port.inside((x+r*Math.cos(angle))*1000,y*1000,(z+r*Math.sin(angle))*1000);
      }
    }
  }else inside=Math.hypot(x,z)+r<=radius(target,y,Math.atan2(z,x));
  return {time,port:port.id,position,offset,inside};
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
    if(!(t>0&&Number.isFinite(t)&&b+2*a*t<0)||first&&first.time<t-1e-7)continue;
    const position=point.map((x,k)=>x+velocity[k]*t-(k===1?.5*g*t*t:0));
    const hit=portHit(target,port,position,r,t);
    if(preferHit(first,hit))first=hit;
  }
  return first;
}
// 목표 경유점까지 병진과 회전을 따로 제한한다. 정지한 상대 용기는 접촉 검사에만 남긴다.
function plannedWall(c,target,r){
  const moving=c.x!==target.x||c.y!==target.y||c.z!==target.z;
  const turning=['rx','ry','a'].some(k=>(c[k]||0)!==(target[k]||0));
  return (moving?.24:0)+(turning?2.3*r:0);
}
// 자동 동작 중에만 다음 강체 자세를 복사본에서 예측한다. 입력·수량은 수정하지 않는다.
export function motionWindow(s,budgetUs,limit=4166,count=16){
  if(!s.action||s.pour||!s.n||(!s.specialBatch&&s.cups.some(c=>c.shape)))return null;
  const {cups,targets,action,time}=s;
  const radii=cups.map(c=>{
    const b=bounds(c);
    return Math.hypot(...b.slice(0,3).map((x,i)=>Math.max(Math.abs(x),Math.abs(b[i+3]))));
  });
  const plan=Math.max(...cups.map((c,i)=>plannedWall(c,i===action.from?action.points[0]:targets[i],radii[i])));
  const dx=.25*s.d;
  const us=Math.floor(Math.min(limit,4166,1e6*dx/(plan+s.maxSpeed+.35),
    1e6*Math.sqrt(dx/Math.abs(s.g)),budgetUs));
  const min=count===1?1:2;
  if(!Number.isFinite(us)||us<1||budgetUs<us*min)return null;
  const next=structuredClone({cups,targets,action,time,blockedUntil:s.blockedUntil,obstacle:s.obstacle});
  const frames=[];
  let wall=0;
  for(let i=0;i<Math.min(16,count,Math.floor(budgetUs/us))&&next.action;i++){
    // 재고·유량 경계를 지나기 전에 묶음을 닫고 새 표본은 승인된 단일 스텝에서만 읽는다.
    if(sampleDue(next.action,next.time)){
      if(i<min)return null;
      return {...motionWindow(s,i*us,us,i),boundary:'feedback'};
    }
    advance(next,us/1e6);
    // 바닥 높이 보정으로 병진이 커질 수 있다. 실제 자세 간 속력 상한으로 다시 검사한다.
    for(const [k,c] of next.cups.entries())
      wall=Math.max(wall,Math.hypot(c.u,c.v,c.w)+Math.hypot(...c.spin)*radii[k]);
    const boundary=next.obstacle?'obstacle':!next.action?'finished':
      !!next.action.guide!==!!action.guide?'guide':
      next.action.hold!==action.hold?'hold':
      next.action.points.length!==action.points.length||!!next.action.home!==!!action.home?'waypoint':
      !((wall+s.maxSpeed)*us<=dx*1e6)?'speed':null;
    if(boundary){
      // 사건 전까지의 온전한 구간을 승인본에서 다시 만든다. 사건은 단일 스텝에서 처리한다.
      if(i<min)return null;
      const prefix=motionWindow(s,i*us,us,i);
      return prefix&&{...prefix,boundary};
    }
    frames.push(next.cups.map(c=>({...c})));
    next.time=(Math.round(next.time*1e6)+us)/1e6;
  }
  return frames.length>=min?{frames,us,wall,next,boundary:'budget'}:null;
}
export function adjustRoute(current,proposal){
  if(['jobId','epoch','planId','step','throughSeq'].some(k=>current[k]!==proposal[k])||
    !proposal.safe||!proposal.improved||!(proposal.returnTime<=proposal.remaining)||
    current.replacedAt===current.step||!proposal.offsets.length)return null;
  const delta=[0,1].map(k=>-proposal.offsets.map(p=>p[k]).sort((a,b)=>a-b)[proposal.offsets.length>>1]);
  return Math.hypot(...delta)>proposal.clearance?delta:null;
}
export function routeOptions(s,target,from=0){
  const source=s.cups[from],input={cups:s.cups,targets:s.targets,time:s.time,d:s.d,unit:s.unit,inv:s.inv};
  path(input,from,true);
  if(!input.action)return [];
  const center=[0,0,0];
  let n=0;
  for(let i=0;i<s.n;i++)if(s.inv.place[i]===from+1){
    const q=local(source,s.x[i],s.y[i],s.z[i]);
    for(let k=0;k<3;k++)center[k]+=q[k];
    n++;
  }
  if(!n)return [];
  for(let k=0;k<3;k++)center[k]/=n;
  const rows=[];
  for(const port of openings(source)){
    const point=port.center.map(x=>x/1000);
    const toe=center[0]-point[0];
    const action=structuredClone(input.action),poses=action.points;
    const high=poses[0];
    // 앞코를 목보다 높게 들어 올린 뒤 입술을 향해 회전한다.
    if(source.shape&&Math.abs(toe)>s.d)poses.splice(1,0,{...high,a:-Math.sign(toe)*.72});
    const pose=poses.at(-1);
    const origin=world(pose,...point);
    const wall=wallVelocity(pose,...origin);
    const velocity=wall.map((v,k)=>v+(k===0?Math.sign(pose.a||1)*Math.sqrt(2*s.g*Math.max(s.d,Math.abs(toe))):0));
    const hit=landing(target,origin,velocity,s.g,s.d/2);
    if(!hit)continue;
    const [dx,,dz]=hit.offset;
    pose.x-=dx;pose.z-=dz;
    const start=world(pose,...point);
    let previous=start,reason=null;
    const pieces=Math.ceil(hit.time/.002);
    for(let j=1;j<=pieces;j++){
      const t=hit.time*j/pieces;
      const p=start.map((v,k)=>v+velocity[k]*t-(k===1?.5*s.g*t*t:0));
      if(sweep(target,previous,p,s.d/2)){reason='중간 벽';break;}
      previous=p;
    }
    const clearance=(port.radius??source.R*1000)*.001-s.d/2;
    rows.push({portId:port.id,poses,flightTime:hit.time,offset:hit.offset,clearance,
      reason:reason||(clearance<=0?'출구 협소':null),action});
  }
  return rows;
}
