// 구와 광선이 만나는 길이와 반해상도 표본 수를 구한다.
export function thickness(z,r,offset,opaque){
  const span=Math.sqrt(Math.max(0,r*r-offset*offset));
  return Math.max(0,Math.min(z+span,opaque)-z+span);
}
export const resolution=(w,h)=>[Math.ceil(w/2),Math.ceil(h/2)];
