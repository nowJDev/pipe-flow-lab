// 비교 실행을 원본 장면과 분리하고 진행률과 승인한 결과만 전송한다.
import {compareSolvers,compareInputs,runOne,bootInputs} from './compare.js';
onmessage=async({data:{solver,spec,fraction,boot}})=>{
  try{
    if(solver){
      const input={...spec,nozzle:spec.cups[0].x,height:.17,rate:50,pour:solver==='supply'};
      const rows=await compareSolvers(input,[.1,.25,.5],progress=>postMessage({progress}));
      postMessage({rows});return;
    }
    const inputs=boot?bootInputs():compareInputs(spec,fraction);
    const results=inputs.map((input,i)=>runOne(input,boot?6:1.05,p=>postMessage({progress:Math.min(99,Math.floor(100*(i+p)/inputs.length))})));
    if(!fraction&&Math.abs(results[0].initial-results[1].initial)>inputs[0].d**3*1e6+1e-8)throw Error('실제 초기량이 달라 비교할 수 없습니다.');
    postMessage({results,mm:inputs[0].d*1000});
  }catch(e){postMessage({error:e.message});}
};
