// 승인된 이웃 수와 급수 이력으로 수면·물줄기·물방울을 구분한다.
import {pairs} from './neighbors.js';

export function classify(count,jet,h,dt){
  const next=count>=8?2:jet?1:count<=2?3:h.value===3?3:2;
  if(!h.value||next===h.value||h.value===1&&!jet){
    h.value=next;h.time=0;h.pending=next;
  }else{
    h.time=(next===h.pending?h.time:0)+dt;
    h.pending=next;
    if(h.time>=.02){h.value=next;h.time=0;}
  }
  return h.value;
}

// 21비트 이력을 단정밀도 성분 하나에 정수로 담는다.
export function packHistory(h,stream,previous){
  const us=Math.min(19999,Math.round((h?.time||0)*1e6));
  return (h?.value||0)|((h?.pending||0)<<2)|(us<<4)|(stream?1<<19:0)|(previous?1<<20:0);
}
export function unpackHistory(v){
  return {value:v&3,pending:(v>>2)&3,time:((v>>4)&32767)/1e6};
}
export function previousStream(s,i,index){
  const j=index?index.get(s.id[i]-1):i-1;
  return j>=0&&s.stream[i]&&s.id[j]===s.id[i]-1&&s.stream[j]===s.stream[i]?j:false;
}
export function updateClasses(s,dt){
  if(s.box)return;
  const list=s.list&&s.backend==='CPU'?s.list:pairs(s);
  const count=s.nearCount??=new Uint16Array(s.capacity);
  count.fill(0,0,s.n);
  for(let k=0;k<list.count;k++){
    count[list.a[k]]++;count[list.b[k]]++;
  }
  let index;
  for(let i=1;i<s.n;i++)if(s.id[i]<=s.id[i-1]){
    index=new Map();
    for(let j=0;j<s.n;j++)index.set(s.id[j],j);
    break;
  }
  for(let i=0;i<s.n;i++){
    const j=previousStream(s,i,index);
    const jet=s.v[i]<-.12&&(s.stream[i]||s.inv.origin[i])&&
      (count[i]>0||j!==false&&
       Math.hypot(s.x[i]-s.x[j],s.y[i]-s.y[j],s.z[i]-s.z[j])<=3*s.d&&!s.separated?.(i,j));
    const item=s.classes[i]??={};
    classify(count[i],jet,item,dt);
  }
}
