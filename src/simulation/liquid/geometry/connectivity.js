// 단면의 양쪽에서 실제 반경을 가진 입자가 지나갈 국소 경로를 찾는다. 길이는 mm다.
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];

export function passage(cup,port,mm,distance=cup.wall){
  if(!(mm>0&&Number.isFinite(mm)))throw RangeError('유효하지 않은 입자 간격');
  const {normal:n,center,from,to,radius,inside}=port;
  const t=cross(n,Math.abs(n[1])<.9?[0,1,0]:[1,0,0]);
  const length=Math.hypot(...t),u=t.map(x=>x/length),v=cross(n,u);
  const point=(a,b,c)=>center.map((x,i)=>x+a*n[i]+b*u[i]+c*v[i]);
  const start=point(-4,0,0),end=point(4,0,0);
  const zone=q=>cup.region(...q)||'outside';
  let first=null,minimum=Infinity;
  function valid(a,b,c){
    const q=point(a,b,c);
    const gap=distance(...q)-mm/2;
    minimum=Math.min(minimum,gap);
    if(!(gap>=0)||a<0&&zone(q)!==from||a>0&&zone(q)!==to||
      !a&&inside&&!inside(...q)){
      first??=q;
      return false;
    }
    return true;
  }
  const result=(open,step)=>({open,start,end,step,minimum,first});
  const straight=()=>{
    for(let i=-16;i<=16;i++)if(!valid(i*.25,0,0))return false;
    return true;
  };
  if(straight())return result(true,.25);
  if(!valid(-4,0,0)||!valid(4,0,0))return result(false,.25);

  // 중심선이 막혔을 때만 면 이웃을 탐색한다. 축 방향으로 ±4 mm, 반경 10 mm 이내로 한정한다.
  const limit=Math.min(radius,10);
  for(const step of [1,.5]){
    const queue=[[-4,0,0]],seen=new Set(['-4,0,0']);
    for(let i=0;i<queue.length;i++){
      const p=queue[i];
      for(let j=0;j<3;j++)for(const sign of [-1,1]){
        const q=p.slice();
        q[j]+=sign*step;
        const [a,b,c]=q,key=q.join(',');
        if(Math.abs(a)>4||b*b+c*c>limit*limit||seen.has(key))continue;
        let clear=true;
        for(let s=.25;s<=step;s+=.25){
          q[j]=p[j]+sign*s;
          if(!valid(...q)){clear=false;break;}
        }
        if(!clear)continue;
        if(a===4&&!b&&!c)return result(true,step);
        seen.add(key);
        queue.push(q);
      }
    }
  }
  return result(false,.5);
}
