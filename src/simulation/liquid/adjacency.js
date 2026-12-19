// 차폐 검사까지 끝난 이웃 쌍을 부호가 있는 양방향 행으로 변환한다.
export function adjacency(n,list,offsets,links,cursor){
  if(n+1>offsets.length||list.count*2>links.length)throw RangeError('이웃 목록 한도 초과');
  offsets.fill(0,0,n+1);
  for(let k=0;k<list.count;k++){offsets[list.a[k]+1]++;offsets[list.b[k]+1]++;}
  for(let i=0;i<n;i++)offsets[i+1]+=offsets[i];
  cursor.set(offsets.subarray(0,n));
  for(let k=0;k<list.count;k++){
    links[cursor[list.a[k]]++]=k+1;
    links[cursor[list.b[k]]++]=-k-1;
  }
}
