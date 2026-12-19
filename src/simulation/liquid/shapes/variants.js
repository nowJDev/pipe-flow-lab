// 기체 관측용 대조군의 통로와 덮개는 일반 용기의 갤러리에서 제외한다.
import {makeHourglass,makeSiphon} from './outlets.js';
import {roundedBox} from './primitives.js';

export function variant(spec,type){
  if(type==='hourglassWide')return {...makeHourglass(10),id:type,name:'모래시계 · 넓은 목'};
  if(type==='vented')return {...makeSiphon(true),id:type,name:'피타고라스 컵 · 정상부 통기'};
  if(type==='twinClosed'){
    const lid=(x,y,z)=>roundedBox(x-20,y-71,z,20.5,1,24.5,0);
    return {...spec,id:type,name:'이중 격실 · 오른쪽 밀폐',
      ports:spec.ports.filter(p=>p.id!=='rimR'),
      wall:(x,y,z)=>Math.min(lid(x,y,z),spec.wall(x,y,z)),
      region:(x,y,z)=>lid(x,y,z)<=0?'':spec.region(x,y,z)};
  }
  throw Error('알 수 없는 기체 대조군');
}
