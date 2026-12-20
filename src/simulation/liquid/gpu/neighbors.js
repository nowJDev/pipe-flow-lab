// GPU 후보 목록의 기준 쌍과 변위 한도, 저장 레이아웃을 계산한다.
export const neighborLimit=96;
// 후보 인덱스의 상위 비트는 이번 밀도 평가에서 제외한 이웃을 나타낸다.
export const inactiveBit=0x80000000;
export function candidateRows(points,d,limit=neighborLimit){
  const rows=points.map(()=>[]);
  for(let i=0;i<points.length;i++)for(let j=0;j<i;j++){
    if(Math.hypot(...points[i].map((v,k)=>v-points[j][k]))>2.4*d)continue;
    if(rows[i].length>=limit||rows[j].length>=limit)throw RangeError('후보 행 한도 초과');
    rows[i].push(j);rows[j].push(i);
  }
  return rows;
}
export const requiresGrid=({offset,d,population,base,list,moving,rollback,resized})=>moving||rollback||resized||!list||population!==base||!(offset<.199*d);
// 27셀 경로의 기준 구현. 같은 해시를 갖는 다른 셀은 좌표로 거른다.
export function gridRows(points,d,buckets=Math.max(1,points.length*2)){
  const cell=points.map(p=>p.map(x=>Math.floor(x/(2.401*d))));
  const hash=([x,y,z])=>((Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791))>>>0)%buckets;
  const rows=Array.from({length:buckets},()=>[]);
  cell.forEach((c,i)=>rows[hash(c)].push(i));
  return cell.map((c,i)=>{
    const hits=[];
    for(let k=0;k<27;k++){
      const key=c.map((x,t)=>x+Math.floor(k/3**t)%3-1);
      for(const j of rows[hash(key)]){
        if(j===i||cell[j].some((x,t)=>x!==key[t]))continue;
        if(Math.hypot(...points[i].map((x,t)=>x-points[j][t]))<=2.4*d)hits.push(j);
        if(hits.length>neighborLimit)throw RangeError('후보 행 한도 초과');
      }
    }
    return hits.sort((a,b)=>a-b);
  });
}
export function location(i,k,n,row=false){
  if(!Number.isInteger(i)||!Number.isInteger(k)||i<0||k<0||i>=n||k>=neighborLimit)throw RangeError('이웃 인덱스 범위 초과');
  return 6*n+(row?i*neighborLimit+k:k*n+i);
}
export function planNeighbors(n,limits){
  const last=location(n-1,neighborLimit-1,n);
  const max=Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize);
  if(!Number.isSafeInteger(n)||n<=0||n>=inactiveBit||last>=2**32||limits.maxStorageBuffersPerShaderStage<8||!(n*64<=max))
    throw RangeError('GPU 이웃 저장 한도 초과');
  const packed=(last+1)*4,listed=packed<=max;
  const orderBytes=listed?packed:n*4;
  return {listed,orderBytes,bytes:3*64*n+orderBytes+(2*n+1)*4};
}
