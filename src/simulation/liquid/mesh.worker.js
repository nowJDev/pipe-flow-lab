// 정지된 표본 한 개만 처리하고 생성한 배열의 소유권을 화면에 넘긴다.
import {buildSurface} from './mesh.js';
onmessage=({data:{sample,cup,resolution}})=>{
  try{
    const r=buildSurface(sample,{cup},resolution);
    if(r.audit&&r.triangles){
      const {fail,selected}=r.audit;
      r.reason=resolution+'³ 적용 · '+r.triangles.toLocaleString()+'개 삼각형 · 메시 체적 오차 '+
        (selected.relativeError*100).toFixed(2)+'%'+(fail?' · '+fail+' · 원래 등면 유지':'');
    }
    postMessage(r,[r.positions.buffer,r.normals.buffer]);
  }catch(e){postMessage({step:sample.step,reason:e.message});}
};
