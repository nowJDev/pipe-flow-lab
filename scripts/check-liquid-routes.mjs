// 28종 양방향의 급수 예산·직하 낙점과 강체 경로를 검사한다. PBF 물리 이송 시험과 별개다.
import {pathToFileURL} from 'node:url';
import {writeFileSync} from 'node:fs';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {planSelection} from '../src/simulation/liquid/gallery.js';
import {advance,landing} from '../src/simulation/liquid/motion.js';
import {control} from '../src/simulation/liquid/engine.js';
import {openings} from '../src/simulation/liquid/ports.js';
import {world} from '../src/simulation/liquid/vessels.js';
import {grid,quantities,account} from './liquid-grid.mjs';

const keys=['x','y','z','rx','ry','a'];
const xyz=c=>keys.map(k=>c[k]??0);
const same=(a,b)=>xyz(a).every((x,i)=>Math.abs(x-xyz(b)[i])<1e-7);
const dt=.004;

// 유체가 없으므로 각 경유점의 출구에서 수직 낙하하는 가상 중심선만 검사한다.
// 실제 분사 속도나 깔때기 벽 접촉 후의 궤적·수납량을 뜻하지 않는다.
function probe(action,target,r){
  const g=action.guide;
  let probes=0,direct=0,guided=0;
  for(const c of action.points){
    if(Math.abs(c.a)<1)continue;
    for(const p of openings(c)){
      const point=world(c,...p.center.map(x=>x*.001));
      const hit=landing(target,point,[0,0,0],9.81,r);
      probes++;
      if(hit?.inside)direct++;
      if(g&&point[1]>=g.y+g.height&&Math.hypot(point[0]-g.x,point[2]-g.z)+r<=g.top)guided++;
    }
  }
  return {probes,direct,guided};
}

function move(s,home,from){
  // 수량에 따라 생성된 경로를 유지하고 배출 대기 시 잔량이 없는 경우의 복귀를 검사한다.
  // 가상의 재고를 실제 수납량으로 보고하지 않는다.
  s.inv.counts[from+1]=0;
  while(s.action&&s.time<9-1e-8){
    const step=Math.min(dt,9-s.time);
    advance(s,step);
    s.time+=step;
    if(s.obstacle)return {status:'obstacle',seconds:s.time};
    if(!s.cups.every(c=>xyz(c).every(Number.isFinite)))return {status:'nonfinite',seconds:s.time};
  }
  const status=s.action?'timeout':!same(s.cups[from],home)?'away':'returned';
  return {status,seconds:Math.round(s.time*1000)/1000};
}

export function checkRoute(a,b,from,ml,cache){
  const cups=homes(from?[b,a]:[a,b]);
  const row={a,b,from,ml,kind:'kinematic'};
  const plan=planSelection({mode:'legacy',device:'cpu',fill:0},cups);
  if(plan.kind!=='apply')return {...row,status:'unsupported',reason:plan.reason};
  const {mm}=plan.effective,d=mm*.001,unitPL=Math.round(mm**3*1e6),requestedPL=ml*1e9;
  const required=Math.floor(requestedPL/unitPL),remainder=requestedPL-required*unitPL;
  const home={...cups[from]},target=cups[1-from];
  const {nozzle,height,nozzleZ}=inletFor(home);
  const inletHit=landing(home,[nozzle,height-.006,nozzleZ],[0,-50e-6/(Math.PI*.008**2),0],9.81,d/2);
  Object.assign(row,{mm,required,capacity:plan.capacity,remainder:remainder/1e9,inletHit:!!inletHit?.inside});
  if(!(required>0&&remainder>=0&&remainder<unitPL))throw Error('급수 예산 오류');
  if(required>plan.capacity)return {...row,status:'limit'};
  const counts=[0,0,0,0];
  if(a!=='funnel'&&a!=='hourglass')counts[from+1]=required;
  const s={cups,targets:structuredClone(cups),lastSeq:0,d,time:0,unit:unitPL/1e9,inv:{counts,flux:{},zones:{}}};
  control(s,{seq:1,action:'transfer',id:from,requireContent:true});
  if(!s.action){
    const status=!s.block?'missing':a==='hourglass'||b==='hourglass'?'sealed':a==='funnel'?'drain':'blocked';
    return {...row,status,reason:s.block};
  }
  Object.assign(row,probe(s.action,target,d/2));
  const {points,speed,guide,duration}=s.action;
  // 같은 출발·도착과 같은 자세열에서 높이와 속도가 일치할 때에만 강체 적분을 공유한다.
  // 입자 간격·가이드 반경·수량에 따른 노즐과 낙점 검사는 매번 실행한다.
  const key=JSON.stringify([a,b,from,points.map(xyz),speed,duration,guide?.y,guide?.height]);
  const previous=cache?.get(key);
  if(previous)return {...row,...previous,reused:true};
  const result=move(s,home,from);
  cache?.set(key,result);
  return {...row,...result,reused:false};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const cache=new Map(),jobs=grid(),rows=jobs.map(job=>checkRoute(...job,cache));
  const summary=account(jobs,rows);
  if(process.argv[2])writeFileSync(process.argv[2],rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  const byVolume=quantities.map(ml=>{
    const subset=rows.filter(r=>r.ml===ml);
    return {ml,...account(grid(/.*/,[ml]),subset).counts};
  });
  console.log(JSON.stringify({kind:'kinematic',dt,checked:rows.length,integrated:cache.size,
    reused:rows.filter(r=>r.reused).length,probes:rows.reduce((n,r)=>n+(r.probes??0),0),
    inletMiss:rows.filter(r=>r.a!=='hourglass'&&!r.inletHit).length,
    noVerticalCapture:rows.filter(r=>r.probes&&!r.direct&&!r.guided).length,
    ...summary,byVolume},null,2));
  if(summary.pending.length||rows.some(r=>!['sealed','drain','limit','returned','unsupported'].includes(r.status)))process.exitCode=1;
}
