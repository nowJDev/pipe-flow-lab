// 내부 통로와 격실의 벽을 만들고 관측할 단면에 양쪽 구역을 지정한다.
import {length,port,openBody} from './primitives.js';

const {min,max,abs,PI,cos,sin}=Math;
const up=[0,1,0],right=[1,0,0];
const ring=openBody('도넛 컵',[-49,-4,-49,49,48,49],25,0x1ebebb,
  (x,y,z)=>max(abs(length(x,z)-32.5)-12.5,-y),[32.5,48,0],12.5);
ring.region=(x,y,z)=>y>=0&&y<48&&abs(length(x,z)-32.5)<12.5?(x<0?'back':'front'):'';
ring.ports=[];
for(const sign of [1,-1]){
  const label=sign>0?'front':'back';
  ring.ports.push(port('rim-'+label,[32.5*sign,48,0],60,up,label,'outside',
    (x,y,z)=>abs(length(x,z)-32.5)<12.5&&(sign>0?x>=0:x<0)));
}
for(const sign of [1,-1])ring.ports.push(port(sign>0?'left':'right',[0,24,32.5*sign],28,
  [-1,0,0],'front','back',(x,y,z)=>abs(y-24)<=24&&abs(z-sign*32.5)<=12.5));

// 같은 각도에서 위아래 두 층을 구분한다. 통로 시작과 끝의 바깥쪽도 유한하게 막는다.
function spiralVoid(x,y,z){
  const r=length(x,z);
  const neck=max(length(x-32,z)-8,90-y);
  // 수조 안으로 관을 반경만큼 겹친다. 3 mm 겹침은 결합 거리의 최솟값이
  // 1.5 mm라서 4 mm 입자가 이음부 중심에서도 벽에 가로막힌다.
  // 뒤집었을 때 수평 천장에 고이지 않도록 목으로 완만하게 모이는 수조를 쓴다.
  const throat=length(x+32,z);
  const roof=24-.24*max(0,throat-6);
  const tank=min(max(r-42,-y,y-roof),max(throat-8,16-y,y-40));
  if(y<13||y>110)return min(tank,neck);
  const angle=Math.atan2(-z,-x);
  let turn=Infinity;
  for(let k=0;k<3;k++){
    const t=angle+k*2*PI;
    turn=min(turn,max(-t*32,(t-3*PI)*32,abs(y-40-18*t/PI)-12));
  }
  return min(tank,neck,max(abs(r-32)-8,turn));
}
const spiral=openBody('나선형 컵',[-46,-4,-46,46,116,46],16,0x5a7ee4,
  spiralVoid,[32,116,0],8);
spiral.region=(x,y,z)=>y<116&&spiralVoid(x,y,z)<0?(y<24?'basin':'channel'):'';
spiral.ports[0].from='channel';
spiral.ports.push(port('start',[-32,24,0],8,up,'basin','channel'));

// 3개의 수직판은 높은 수위에서는 넘을 수 있고 낮은 수위에서는 번갈아 난 창으로만 연결된다.
const cells=['a','b','c','d'];
function mazeVoid(x,y,z){
  const plate=max(min(max(abs(x)-1,-20-z),max(abs(abs(x)-24)-1,z-20)),y-52);
  return max(abs(x)-48,abs(z)-36,-y,-plate);
}
const maze=openBody('미로 컵',[-52,-4,-40,52,70,40],16,0x32aa90,mazeVoid,[-36,70,0],12);
maze.region=(x,y,z)=>y<70&&mazeVoid(x,y,z)<0?cells[Math.floor((x+48)/24)]:'';
maze.ports=[];
for(let i=0;i<4;i++){
  const mid=i*24-36;
  maze.ports.push(port('rim-'+cells[i],[mid,70,0],39,up,cells[i],'outside',
    (x,y,z)=>x>=mid-12&&x<mid+12&&abs(z)<=36));
  if(i===3)break;
  const side=i===1?-28:28;
  maze.ports.push(
    port('gap'+i,[mid+12,26,side],28,right,cells[i],cells[i+1],
      (x,y,z)=>abs(z-side)<=8&&y>=0&&y<52),
    port('over'+i,[mid+12,61,0],38,right,cells[i],cells[i+1],
      (x,y,z)=>abs(y-61)<=9&&abs(z)<=36));
}

function twinVoid(x,y,z){
  return max(abs(x)-40,abs(z)-24,-y,min(1-abs(x),max(abs(y-16)-8,abs(z)-10)));
}
const twin=openBody('이중 격실 컵',[-44,-4,-28,44,72,28],16,0x1dada8,twinVoid,[-20,72,0],19);
twin.region=(x,y,z)=>y<72&&twinVoid(x,y,z)<0?(x<0?'left':'right'):'';
twin.ports=[
  port('rimL',[-20,72,0],32,up,'left','outside',(x,y,z)=>x>=-40&&x<=-1&&abs(z)<=24),
  port('rimR',[20,72,0],32,up,'right','outside',(x,y,z)=>x>=1&&x<=40&&abs(z)<=24),
  port('window',[0,16,0],13,right,'left','right',(x,y,z)=>abs(y-16)<=8&&abs(z)<=10),
];

const hex=(x,z)=>max(abs(x),.5*abs(x)+Math.sqrt(.75)*abs(z))-14;
const petals=Array.from({length:6},(_,i)=>({u:cos(i*PI/3),v:sin(i*PI/3),id:'cell'+(i+1)}));
function hexVoid(x,y,z){
  let d=hex(x,z);
  for(const {u,v} of petals){
    // 창의 양 끝을 칸 안쪽으로 연장해 겹친 경계가 충돌면으로 남지 않게 한다.
    d=min(d,hex(x-30*u,z-30*v),max(abs(u*x+v*z-15)-10,abs(u*z-v*x)-6,abs(y-16)-8));
  }
  return max(-y,d);
}
const honeycomb=openBody('벌집 컵',[-49,-4,-48,49,64,48],12,0xe1a632,hexVoid,[0,64,0],16);
honeycomb.revision=2;
honeycomb.region=(x,y,z)=>{
  if(y>=64||hexVoid(x,y,z)>=0)return '';
  let best=15,region='main';
  for(const {u,v,id} of petals){
    const projection=x*u+z*v;
    if(projection>best){best=projection;region=id;}
  }
  return region;
};
honeycomb.ports[0].inside=(x,y,z)=>hex(x,z)<=0;
honeycomb.ports[0].radius=16.2;
for(const {u,v,id} of petals){
  honeycomb.ports.push(port('rim-'+id,[30*u,64,30*v],16.2,up,id,'outside',
    (x,y,z)=>hex(x-30*u,z-30*v)<=0));
  honeycomb.ports.push(port('gate-'+id,[15*u,16,15*v],10,[u,0,v],'main',id,
    (x,y,z)=>abs(y-16)<=8&&abs(z*u-x*v)<=6));
}
export default {ring,spiral,maze,twin,honeycomb};
