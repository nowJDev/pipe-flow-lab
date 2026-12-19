// 안와와 굴곡은 물길에 포함하고 날개·톱니·뿔은 외벽에만 덧붙인다.
import {ellipsoid,length,limb,roundedBox,openBody,port} from './primitives.js';

const {min,max,abs,cos,PI}=Math;
const right=[1,0,0];

function skullVoid(x,y,z){
  const head=ellipsoid(x,y-50,z,42,44,38);
  const jaw=roundedBox(x,y-20,z-8,26,21,24,13);
  const socket=ellipsoid(abs(x)-15,y-45,z-36,12,13,15);
  const nose=ellipsoid(x,y-29,z-32,5,9,9);
  return max(-y,min(head,jaw),-socket,-nose);
}
function skullDetail(x,y,z){
  const temple=ellipsoid(abs(x)-29,y-32,z-21,10,9,10);
  const tooth=abs(x)<21?roundedBox(x-Math.round(x/6)*6,y-9,z-34+x*x*.015,2.5,7,4,1.5):Infinity;
  const ridge=ellipsoid(abs(x)-17,y-59,z-34+.005*x*x,15,4,6);
  return min(tooth,temple,ridge);
}
const skull=openBody('해골 잔',[-47,-4,-43,47,82,43],32,0xd9b588,
  skullVoid,[0,82,0],32,skullDetail);

const duckNeck=limb(25,38,31,70,10);
function duckVoid(x,y,z){
  const trunk=ellipsoid(x,y-26,z,49,28,32);
  const head=ellipsoid(x-32,y-72,z,18,18,17);
  const inlet=max(length(x+14,z)-15,37-y);
  const beak=max(abs(z)-11,abs(y-70)-6,38-x);
  return max(-y,min(trunk,duckNeck(x,y,z),head,inlet,beak));
}
function feather(x,y,z){
  const wing=ellipsoid(x+10,y-29+.19*x,abs(z)-28,29,12,9);
  const tail=ellipsoid(x+45,y-39+.53*(x+45),z,16,7,15);
  const eye=ellipsoid(x-40,y-77,abs(z)-15,4,4,4);
  const bill=max(abs(z)-15,abs(abs(y-70)-6)-3,abs(x-55)-12);
  return min(wing,tail,eye,bill);
}

// 등으로 채우고 입으로 따르는 두 형상은 각 면만 개방한다.
function animal(name,bounds,width,color,inside,detail,mouth,spout){
  const [[cx,top],inlet]=mouth,[[end,cy],w,h]=spout;
  return {name,bounds,width,color,
    wall(x,y,z){
      const f=inside(x,y,z);
      const opening=max(length(x-cx,z)-inlet-3,top-y);
      return max(-f,min(f-2,detail(x,y,z)),x-end,-opening,y<0?-4-y:-Infinity);
    },
    region:(x,y,z)=>x<end&&(y<top||length(x-cx,z)>inlet)&&inside(x,y,z)<0?'main':'',
    ports:[
      port('rim',[cx,top,0],inlet),
      port('spout',[end,cy,0],length(w,h),right,'main','outside',
        (x,y,z)=>inside(end,y,z)<=0),
    ],
  };
}
const duck=animal('오리 용기',[-63,-4,-38,67,94,38],12,0xeebe39,
  duckVoid,feather,[[-14,58],15],[[67,70],11,6]);

function bulbVoid(x,y,z){
  const globe=length(length(x,z),y-40)-40;
  return min(globe,max(length(x,z)-10,71-y));
}
const bulb=openBody('전구 용기',[-43,-4,-43,43,110,43],20,0xffc13e,
  bulbVoid,[0,110,0],10,(x,y,z)=>{
    const r=length(x,z);
    const screw=y>78?max(r-14-1.8*cos((y-78)*PI/3-Math.atan2(z,x)),abs(y-94)-15):Infinity;
    return min(screw,max(r-19,abs(y+1)-3));
  });

function dumbbellVoid(x,y,z){
  const ball=length(length(abs(x)-54,z),y-30)-31;
  const neck=max(length(y-30,z)-8,abs(x)-35);
  const inlet=max(length(x+54,z)-14,46-y);
  return max(-y,min(ball,neck,inlet));
}
const dumbbell=openBody('덤벨 용기',[-90,-4,-36,90,66,36],16,0x897edc,
  dumbbellVoid,[-54,66,0],14,(x,y,z)=>{
    const grip=max(length(y-30,z)-11.6-cos(x*PI/3),abs(x)-23);
    const stand=max(length(abs(x)-54,z)-19,abs(y+1)-3);
    const rim=max(abs(abs(x)-54)-6,length(y-30,z)-33.8);
    return min(grip,stand,rim);
  });
dumbbell.region=(x,y,z)=>y<66&&dumbbellVoid(x,y,z)<0?(x<0?'left':'right'):'';
dumbbell.ports[0].from='left';
dumbbell.ports.push(port('grip',[0,30,0],8,right,'left','right'));

// 용의 목은 몸체에서 앞쪽으로 뻗은 뒤 뒤로 굽고 다시 턱을 향한다.
const lower=limb(25,31,51,55,13,8);
const upper=limb(51,55,37,81,8);
const throat=limb(37,81,57,100,8);
const tail=limb(-35,34,-69,54,12,2);
const horns=limb(49,106,28,130,5,1.4);
const mane=limb(36,85,17,93,8,1.5);
const whisker=limb(76,100,43,81,3.5,1.5);
function dragonVoid(x,y,z){
  const belly=ellipsoid(x,y-28,z,43,30,31);
  const mouth=max(length(y-100,z)-8,48-x);
  const inlet=max(length(x+12,z)-16,40-y);
  return max(-y,min(belly,lower(x,y,z),upper(x,y,z),throat(x,y,z),mouth,inlet));
}
function dragonDetail(x,y,z){
  const side=abs(z);
  const skull=ellipsoid(x-54,y-101,z,18,14,16);
  const muzzle=roundedBox(x-75,y-101,z,13,11,14,5);
  const eye=ellipsoid(x-60,y-109,side-11,5,5,5);
  const scales=max(ellipsoid(x,y-28,z,43,30,31)-3.3+1.2*cos(x*.8)*cos(y*.7),
    abs(x+7)-25,abs(y-29)-14,15-side);
  return min(skull,muzzle,eye,scales,tail(x,y,z),horns(x,y,side-9),
    mane(x,y,z),whisker(x,y,side-15),max(length(x,z)-23,abs(y+1)-3));
}
const dragon=animal('용 모양 술잔',[-74,-4,-38,88,134,38],16,0x28b284,
  dragonVoid,dragonDetail,[[-12,61],16],[[88,100],8,8]);
export default {skull,duck,bulb,dumbbell,dragon};
