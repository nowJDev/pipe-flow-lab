// 관, 통기구와 분사판의 외벽에서 실제 물길을 빼고 유량 단면을 정의한다.
import {length,port,limb} from './primitives.js';

const {abs,min,max,sqrt,PI,sin,cos}=Math;
const down=[0,-1,0],right=[1,0,0];

// 사이펀 중심선의 둥근 꼭대기와 두 수직 관을 잇는다.
function tubeRadius(x,y,z){
  return y>55?length(length(x,y-55)-10,z):length(abs(x)-10,z);
}
export function makeSiphon(vent=false){
  const through=(x,y,z)=>max(tubeRadius(x,y,z)-6,x<0?8-y:-15-y);
  const tube=(x,y,z)=>through(x,y,z)<=0||vent&&y>=65&&y<=73&&length(x,z)<6;
  const ports=[
    port('rim',[-25,95,0],63,[0,1,0],'main','outside',(x,y,z)=>length(x,z)<38),
    port('drain',[10,-15,0],6,down,'tube'),
    port('intake',[-10,8,0],6,[0,1,0],'main','tube'),
  ];
  if(vent)ports.push(port('vent',[0,73,0],6,[0,1,0],'tube','main'));
  return {name:'피타고라스 컵',revision:2,bounds:[-40,-44,-40,40,95,40],width:12,color:0x529ade,ports,
    wall(x,y,z){
      const r=length(x,z),t=tubeRadius(x,y,z);
      const body=max(r-40,y-95,-4-y,min(y,38-r));
      const stand=max(length(abs(x)-31,abs(z)-14)-4,-44-y,y+2);
      const pipe=max(t-8,x<0?8-y:-15-y);
      // 관을 통과하는 구멍은 원통 바닥과 겹치는 구간까지 연속해서 도려낸다.
      const chimney=vent?max(r-8,y-73,65-y):Infinity;
      // 8 mm 흡입구의 빈 공간을 내부 바닥까지만 겹쳐 관 아래의 가상 충돌면을 없앤다.
      return max(min(body,stand,pipe,chimney),x<0?min(y,6-t):6-t,vent?min(y-65,6-r):-Infinity);
    },
    region(x,y,z){
      if(tube(x,y,z))return 'tube';
      if(y<0||y>=95||length(x,z)>=38)return '';
      if(x<0&&y<8)return 'main';
      return tubeRadius(x,y,z)>8?'main':'';
    },
    fill:(x,y,z)=>!tube(x,y,z),
  };
}

export function makeHourglass(radius=6){
  const chamber=(x,y,z)=>{
    const h=abs(y-40);
    const width=min(32,radius+1.35*max(0,h-8),32-.7*max(0,h-33));
    return max(length(x,z)-width,h-40);
  };
  return {name:'모래시계',bounds:[-37,-4,-37,37,84,37],width:radius*2,color:0x987ce3,
    wall(x,y,z){
      const f=chamber(x,y,z);
      const end=max(length(x,z)-37,abs(abs(y-40)-41)-3);
      return max(-f,min(f-2,end));
    },
    region:(x,y,z)=>chamber(x,y,z)<0?(y<40?'lower':'upper'):'',
    ports:[port('neck',[0,40,0],radius,[0,1,0],'lower','upper')],
  };
}

function handle(x,y,z){
  if(x>-30)return Infinity;
  return length(length((x+36)*.87,y-43)-24,z)-4;
}
const stem=limb(31,29,59,41,10,8);
const crest=limb(59,41,78,71,8);
const nozzle=limb(78,71,95,71,8);
function tea(x,y,z){
  const body=max(-y,length(length(x,z),y-39)-43);
  const mouth=max(length(x,z)-19,67-y);
  return min(body,mouth,stem(x,y,z),crest(x,y,z),nozzle(x,y,z));
}
const teapot={name:'주전자',bounds:[-69,-4,-45,90,86,45],width:16,color:0xef7559,
  wall(x,y,z){
    const f=tea(x,y,z),r=length(x,z);
    const outer=min(f-2,handle(x,y,z),max(r-24,abs(y-84)-2),max(r-23,abs(y+1)-3));
    return max(-f,outer,x-90,y-86);
  },
  region:(x,y,z)=>y<86&&x<90&&tea(x,y,z)<0?'main':'',
  ports:[port('rim',[0,86,0],19),port('spout',[90,71,0],8,right)],
};

const rose=Array.from({length:7},(_,i)=>[64+(i?12*cos((i-1)*PI/3):0),i?12*sin((i-1)*PI/3):0]);
const branch=limb(24,21,79,64,12);
function waterVoid(x,y,z){
  const can=max(length(x,z)-34,-y);
  const tube=branch(x,y,z);
  if(x<72)return min(can,tube);
  const r=length(y-64,z);
  const head=max(r-18,78-x,x-94);
  let f=min(head,tube);
  // 분사판 안쪽을 구멍마다 접시형으로 가공해 평평한 사각지대를 줄인다.
  if(x>90)for(const [cy,cz] of rose)f=min(f,max(length(y-cy,z-cz)-4-1.5*max(0,97-x),91-x,r-17.5));
  return f;
}
const wateringCan={name:'물뿌리개',bounds:[-69,-4,-36,98,84,36],width:8,color:0x73bf51,
  wall(x,y,z){
    const f=waterVoid(x,y,z);
    const disc=max(length(y-64,z)-20,78-x,x-98);
    return max(-f,min(f-2,disc,handle(x,y,z),max(length(x,z)-36,-4-y)),x-98,y-84);
  },
  region:(x,y,z)=>x<98&&y<84&&waterVoid(x,y,z)<0?'main':'',
  ports:[port('rim',[0,84,0],34),...rose.map(([y,z],i)=>port('jet'+(i+1),[98,y,z],4,right))],
};

const funnelWidth=y=>8+37*max(0,min(y,60))/60;
const funnel={name:'깔때기',bounds:[-48,-65,-48,48,60,48],width:16,color:0x52c3c0,
  wall(x,y,z){
    const f=length(x,z)-funnelWidth(y);
    const shell=max(-f,f-2.5,y-60,-25-y);
    const feet=max(length(abs(x)-32,abs(z)-18)-3,-65-y,y-50);
    return max(-f,min(shell,feet));
  },
  region:(x,y,z)=>y>=-25&&y<60&&length(x,z)<funnelWidth(y)?'main':'',
  ports:[port('rim',[0,60,0],45),port('drain',[0,-25,0],8,down)],
  fill:()=>false,
};

export default {pythagoras:makeSiphon(),hourglass:makeHourglass(),teapot,wateringCan,funnel};
