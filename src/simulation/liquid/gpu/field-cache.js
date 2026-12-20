// 지역 좌표의 불변 거리장만 장치와 분리하여 페이지 메모리에 보관한다.
import {bounds} from '../pose.js';
import {model} from '../geometry/compile.js';

export function fieldSpec(c,d){
  const step=Math.min(d/2,.002/3),pad=1.5*d+step*2;
  const b=bounds(c),low=b.slice(0,3).map(x=>x-pad);
  const size=low.map((x,k)=>Math.ceil((b[k+3]+pad-x)/step)+1);
  const analytic=!!(['glass','tall'].includes(c.type)&&!c.rimRadius&&c.base===.004&&c.profile?.length>=2&&
    c.profile[0][0]===0&&c.profile.at(-1)[0]===c.H&&c.profile.every(p=>p[1]===c.R));
  const mesh=c.shape?c.meshStepMm:null;
  const key=JSON.stringify(['local-field-3-m',analytic?'cylinder':'rg16float',mesh!=null?'bvh':'implicit',
    mesh,model(c.type)?.revision??1,c.type,c.H,c.R,c.base,c.rimRadius,c.profile,b,d,step,pad,size]);
  return {key,low,step,size,analytic};
}

export function fieldCache(limit=96*1024**2){
  const entries=new Map();
  let bytes=0;
  return {
    get bytes(){return bytes;},
    get(key){
      const item=entries.get(key);
      if(item){entries.delete(key);entries.set(key,item);}
      return item;
    },
    put(key,item){
      const n=item.data.byteLength;
      if(!n||n>limit)return false;
      const old=entries.get(key);
      if(old){bytes-=old.data.byteLength;entries.delete(key);}
      while(bytes+n>limit){
        const [k,first]=entries.entries().next().value;
        bytes-=first.data.byteLength;
        entries.delete(k);
      }
      entries.set(key,item);bytes+=n;
      return true;
    }
  };
}
