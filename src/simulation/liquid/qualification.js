// 표시 품질, 급수량과 진행률을 물리 오차와 별개로 판정한다.
import {allNames} from './vessels.js';
import {spacingPlan} from './gallery.js';
import {homes} from './controls.js';
import {levels} from './backend.js';
export function qualify({mm,time,created,initial,n,drained,block,unsent=0}){
  const unit=mm**3/1000,ml=created*unit;
  const room=(levels.get(mm)-initial)*unit;
  const pace=time>=5.7,quantity=ml>=294&&ml<=306;
  const delta=Math.abs(initial+created-n-drained);
  return {ml,room,pace,quantity,delta,error:initial+created?delta/(initial+created):null,
    pass:room>=300&&pace&&quantity&&!delta&&!block&&!unsent};
}
export function chooseDisplay(history,{level,budget=1000/30},request){
  if(request!=='auto')return Number(request);
  if(history.length>=2&&history.slice(-2).every(x=>x.p95>budget))return Math.max(0,level-1);
  if(history.length>=5&&history.slice(-5).every(x=>x.p95<=.75*budget&&x.pace>=.95))return Math.min(2,level+1);
  return level;
}
export function coverage(){
  const models=Object.keys(allNames),problems=[];
  let pairs=0;
  for(const a of models)for(const b of models){
    const cups=homes([a,b]),plan=spacingPlan(cups,0);
    const right=cups[0].x+(cups[0].bounds?.[3]??cups[0].R+.012);
    const left=cups[1].x+(cups[1].bounds?.[0]??(b==='mug'?-.077:-cups[1].R-.012));
    if(!(right<left&&(!plan.ok?plan.reason:plan.mm>0)))problems.push([a,b]);
    pairs++;
  }
  return {models:models.length,pairs,problems};
}
