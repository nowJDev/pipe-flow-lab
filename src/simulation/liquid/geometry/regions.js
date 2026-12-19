// 1 mm 층별 내부 부피를 적분하고 등가 수위를 역산한다.
export function sections(spec){
  const b=spec.bounds,lo=Math.floor(b[1]),prefix=[0];
  let total=0;
  for(let y=lo+.5;y<b[4];y++){
    let area=0;
    for(let x=Math.floor(b[0])+.5;x<b[3];x++)for(let z=Math.floor(b[2])+.5;z<b[5];z++)
      if(spec.region(x,y,z))area++;
    total+=area/1000;
    prefix.push(total);
  }
  if(!(total>0))throw Error('빈 계측 공간');
  function at(h){
    const u=Math.max(0,h-lo),i=Math.floor(u);
    return i>=prefix.length-1?total:prefix[i]+(prefix[i+1]-prefix[i])*(u-i);
  }
  function level(ml){
    let l=lo,r=b[4];
    for(let j=0;j<20;j++){
      const m=(l+r)/2;
      if(at(m)<ml)l=m;else r=m;
    }
    return r;
  }
  return {total,at,level};
}

// 대기 개방 직각 부츠의 수평 절단 체적을 둥근 시제품과 독립적으로 적분한다.
export function bootLimit(direction,angle=Math.PI/3){
  let total=0;
  for(let i=0;i<1000;i++)for(let j=0;j<400;j++){
    const x=(i+.5)/10,z=(j+.5)/10,t=direction===0?x-40:direction===1?z-40:-x;
    total+=Math.max(0,Math.min(x<40?100:37.5,100+Math.tan(angle)*t));
  }
  return total/100000;
}

export function reachable(spec){
  const first=spec.ports.find(p=>p.to==='outside')||spec.ports[0];
  const ids=new Set([first.from]);
  for(const id of ids)for(const {from,to} of spec.ports){
    if(to==='outside')continue;
    if(id===from)ids.add(to);
    if(id===to)ids.add(from);
  }
  return ids;
}
