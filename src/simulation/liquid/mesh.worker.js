// 정지된 표본 한 개만 처리하고 생성한 배열의 소유권을 화면에 넘긴다.
import {buildSurface} from './mesh.js';
onmessage=({data:{sample,cup,resolution}})=>{
  try{
    const r=buildSurface(sample,{cup},resolution);
    postMessage(r,[r.positions.buffer,r.normals.buffer]);
  }catch(e){postMessage({step:sample.step,reason:e.message});}
};
