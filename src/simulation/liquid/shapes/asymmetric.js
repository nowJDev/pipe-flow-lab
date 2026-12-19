// 비대칭 용기의 앞코, 굽은 바닥과 독특한 입술을 같은 형상으로 계산한다.
import {length,ellipsoid,roundedBox,openBody} from './primitives.js';

const {max,min,abs,cos,sin,sqrt,PI}=Math;

function bootVoid(x,y,z){
  const radius=18+6*min(1,max(0,(y-28)/65));
  const shaft=length(x,z)-radius;
  const foot=roundedBox(x-29,y-17,z,50,18,19,15);
  const instep=ellipsoid(x-11,y-28,z,26,19,17);
  return max(-y,min(shaft,foot,instep));
}
function leather(x,y,z){
  const band=max(length(x,z)-29,abs(y-95)-4);
  const heel=roundedBox(x,y+3,z,22,4,21,3);
  const sole=roundedBox(x-56,y+2,z,24,3,20,3);
  return min(band,heel,sole,max(length(x,z)-23,abs(y-48)-2));
}

// 로컬 XY에서 110 mm 길이의 원호를 따라 점점 가늘어지는 뿔이다.
const bend=85,arc=110/bend,tip=bend*(1-cos(arc)),height=10+bend*sin(arc);
function hornVoid(x,y,z){
  if(y>height)return length(x,z)-36;
  const u=bend-x,v=height-y,t=min(arc,Math.atan2(v,u));
  if(t===arc)return sqrt((x-tip)**2+(y-10)**2+z*z)-10;
  return length(length(u,v)-bend,z)-(36-26*t/arc);
}
function bananaVoid(x,y,z){
  const side=max(0,abs(z)-6);
  const edge=length(max(0,abs(x)-41),side)-13;
  const bottom=length(x,70-min(y,70))-70;
  return max(edge,bottom+side*side/26);
}
// 두 원과 공통 접선의 교차로 하트의 오목한 홈과 끝점을 만든다.
function heartVoid(x,y,z){
  const u=abs(x),v=z+16;
  const arc=length(u-21,v)-21.5;
  const d=v>0&&u<21+v*1.0847512?(.7352454*u+.677801*v-36.94015):arc;
  return max(d,-y);
}
const A=PI/5,L=length(48-26*cos(A),26*sin(A));
const nx=26*sin(A)/L,nz=(48-26*cos(A))/L;
const peak=48-5/nx,notch=26+5/(nx*cos(A)+nz*sin(A));
function starVoid(x,y,z){
  const a=abs(Math.atan2(z,x));
  const t=abs(a-2*PI/5*Math.round(a*5/(2*PI)));
  const r=length(x,z),u=r*cos(t),v=r*sin(t);
  if((u-peak)*nz>v*nx)return max(-y,length(u-peak,v)-5);
  const a1=u-notch*cos(A),b1=v-notch*sin(A);
  if(a1*nz<b1*nx)return max(-y,5-length(a1,b1));
  return max(-y,(u-48)*nx+v*nz);
}

export default {
  boot:openBody('다스 비어 부츠',[-29,-7,-29,83,100,29],36,0xe99036,bootVoid,[0,100,0],24,leather),
  horn:openBody('뿔잔',[-41,-4,-41,80,height,41],20,0xd9b46b,hornVoid,[0,height,0],36,
    (x,y,z)=>min(max(length(x-tip,z)-16,abs(y+1)-3),max(length(x,z)-40,abs(y-height+5)-3))),
  banana:openBody('바나나 컵',[-58,-4,-23,58,40,23],38,0xf6c023,bananaVoid,[0,40,0],57),
  heart:openBody('하트 컵',[-47,-4,-42,47,65,44],30,0xec5979,heartVoid,[0,65,0],50),
  star:openBody('별 컵',[-49,-4,-52,53,70,52],32,0xeeb532,starVoid,[0,70,0],54),
};
