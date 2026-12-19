// 용기의 거리 함수를 같은 시점에서 추적해 갤러리 미리보기를 그린다.
import {vessel,capacity} from './vessels.js';
import {wallDistance} from './boundaries.js';
import {bounds} from './pose.js';
import {model} from './geometry/compile.js';

onmessage=({data})=>{
  for(const id of data){
    const c=vessel(id),b=bounds(c),col=model(id)?.color??0x62abb9;
    const scale=Math.max((b[3]-b[0]+.35*(b[5]-b[2]))/126,(b[4]-b[1]+.38*(b[5]-b[2]))/100);
    const pixels=new Uint8ClampedArray(144*108*4);
    const cx=(b[0]+b[3])/2,cy=(b[1]+b[4])/2;
    for(let i=0;i<144;i++)for(let j=0;j<108;j++){
      const u=(i-72)*scale,v=(54-j)*scale;
      for(let t=.14;t>=-.14;){
        const a=v*.924+t*.383,h=t*.924-v*.383;
        const x=cx+u*.954+h*.30,z=h*.954-u*.30,y=cy+a;
        const f=wallDistance(c,x,y,z);
        if(f>.0003){t-=Math.min(.007,Math.max(.00035,.45*f));continue;}
        const e=.00025;
        const dx=wallDistance(c,x+e,y,z)-f,dy=wallDistance(c,x,y+e,z)-f,dz=wallDistance(c,x,y,z+e)-f;
        const light=.55+.6*Math.max(0,(-dx*.42+dy*.73+dz*.54)/(Math.hypot(dx,dy,dz)||1));
        const k=(j*144+i)*4;
        pixels[k]=(col>>16)*light+15;pixels[k+1]=((col>>8)&255)*light+15;
        pixels[k+2]=(col&255)*light+15;pixels[k+3]=255;
        break;
      }
    }
    postMessage({id,pixels,ml:capacity(c)},[pixels.buffer]);
  }
};
