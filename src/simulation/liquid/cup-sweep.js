// GPU 하위 스텝의 입자 구와 움직이는 용기·보조 깔때기의 연속 충돌을 독립 감사한다.
import {movingSweep} from './boundaries.js';
import {bounds} from './pose.js';

const epsilon=1e-6;
const clamp=t=>Math.min(1,Math.max(0,t));
function distanceToSegment(x,y,dx,dy){
  const t=clamp((x*dx+y*dy)/(dx*dx+dy*dy||1));
  return Math.hypot(x-t*dx,y-t*dy);
}
// 축대칭 벽은 단면의 목과 사면 두 선분까지의 최단 거리로 양쪽 입술도 감싼다.
export function guideSweep(g,a,b,r){
  const stride=b.map((x,i)=>x-a[i]),travel=Math.hypot(...stride);
  let t=0;
  for(let i=0;i<512;i++){
    const x=Math.hypot(a[0]+t*stride[0]-g.x,a[2]+t*stride[2]-g.z)-g.neck;
    const y=a[1]+t*stride[1]-g.y;
    const gap=Math.min(distanceToSegment(x,y,0,g.stem),
      distanceToSegment(x,y-g.stem,g.top-g.neck,g.height-g.stem))-r;
    if(!Number.isFinite(gap))return 'unresolved';
    if(gap < -epsilon)return 'penetration';
    if(!travel||t>=1||gap+epsilon>=(1-t)*travel)return 'clear';
    const dt=(gap+epsilon)/travel;
    if(!(dt>0))return 'unresolved';
    t=Math.min(1,t+dt);
  }
  return 'unresolved';
}
function motionBound(c){
  const p=bounds(c);
  return Math.hypot(...[0,1,2].map(i=>Math.max(Math.abs(p[i]),Math.abs(p[i+3]))))+(c.rimRadius||0);
}
function intersects(start,end,radius,a,b){
  for(const [i,k] of ['x','y','z'].entries()){
    const x=a[i]-start[k],y=b[i]-end[k];
    if(Math.min(x,y)>radius||Math.max(x,y)<-radius)return false;
  }
  return true;
}

export function verifySweep(check,expected){
  if(check.unresolved||check.checked!==expected)throw RangeError('미확정 연속 충돌 또는 누락된 입자 궤적');
  if(check.leaks)throw RangeError('연속 충돌 검사에서 입자 관통 검출 · '+JSON.stringify(check.first));
}

export function auditMoving(rows,raw,stride,s,offset=0){
  const r=s.d/2;
  if(!(Number.isFinite(r)&&r>0)||s.frames&&s.frames.length!==rows.length)throw Error('검사 자세 또는 반경 누락');
  const radii=s.cups.map(c=>motionBound(c)+r);
  let leaks=0,unresolved=0,checked=0,level=0,first;
  for(const [k,{n}] of rows.entries()){
    if(n>s.capacity||stride<s.capacity*80)throw Error('검사 궤적 범위 오류');
    const frame=new Float32Array(raw,offset+k*stride,stride/4);
    const before=s.frames?.[k-1]??s.cups,after=s.frames?.[k]??s.cups;
    if(before.length!==radii.length||after.length!==radii.length)throw Error('검사 자세 수 오류');
    level=0;
    for(let i=0;i<n;i++){
      const j=s.capacity*4+i*16;
      const a=[frame[i*4],frame[i*4+1],frame[i*4+2]],b=[frame[j],frame[j+1],frame[j+2]];
      if(!a.every(Number.isFinite)||!b.every(Number.isFinite)){unresolved++;continue;}
      let result=s.guide?guideSweep(s.guide,a,b,r):'clear';
      for(let h=0;h<radii.length&&result!=='penetration';h++){
        if(!intersects(before[h],after[h],radii[h],a,b))continue;
        const {status,minimum}=movingSweep(before[h],after[h],a,b,r);
        if(status==='penetration')first??={cup:h,k,i,a,b,r,minimum};
        if(status!=='clear')result=status;
      }
      if(result==='unresolved')unresolved++;
      else {checked++;if(result==='penetration')leaks++;}
      if(frame[j+15]===1)level=Math.max(level,b[1]);
    }
  }
  return {leaks,level,checked,unresolved,first};
}
