// 음향 임피던스로 두 입자의 공통 법선 속도와 압력을 구한다.
export function star(u,v,p,q,a,b,out=[0,0]){
  out[0]=(a*u+b*v+p-q)/(a+b);
  out[1]=(b*p+a*q+a*b*(u-v))/(a+b);
  return out;
}
