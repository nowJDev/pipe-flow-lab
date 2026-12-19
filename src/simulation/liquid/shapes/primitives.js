// 특수 용기의 로컬 mm 좌표에서 벽과 열린 단면을 구성한다.
const {sqrt,min,max,abs}=Math;
export const length=(x,y)=>sqrt(x*x+y*y);
export const ellipsoid=(x,y,z,a,b,c)=>(sqrt((x/a)**2+(y/b)**2+(z/c)**2)-1)*min(a,b,c);
export function roundedBox(x,y,z,a,b,c,r){
  const u=abs(x)-a+r,v=abs(y)-b+r,w=abs(z)-c+r;
  return min(max(u,v,w),0)+sqrt(max(0,u)**2+max(0,v)**2+max(0,w)**2)-r;
}
// 길이가 0이 아닌 XY 선분을 따라 반지름이 변하는 원형 관을 만든다.
export function limb(ax,ay,bx,by,r,R=r){
  const dx=bx-ax,dy=by-ay,inv=1/(dx*dx+dy*dy);
  return (x,y,z)=>{
    const t=max(0,min(1,((x-ax)*dx+(y-ay)*dy)*inv));
    return sqrt((x-ax-t*dx)**2+(y-ay-t*dy)**2+z*z)-r-(R-r)*t;
  };
}
export const port=(id,center,radius,normal=[0,1,0],from='main',to='outside',inside)=>
  ({id,center,radius,normal,from,to,inside});
// 내부 공간을 상단까지 연장한 뒤 외부 고체에서 도려내 입구를 열어 둔다.
export function openBody(name,bounds,width,color,field,center,radius,extra){
  const height=center[1];
  return {name,bounds,width,color,
    wall(x,y,z){
      const f=field(x,y,z);
      const outside=extra?min(f-2,extra(x,y,z)):f-2;
      return max(-f,min(max(outside,y-height),max(f-4,y+1)));
    },
    region:(x,y,z)=>y<height&&field(x,y,z)<0?'main':'',
    ports:[port('rim',center,radius,[0,1,0],'main','outside',(x,y,z)=>field(x,height,z)<0)],
  };
}
