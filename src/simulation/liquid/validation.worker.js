// 검증 실행의 일시정지와 재개를 실험 Worker에서 분리한다.
import {drop,pressureReference} from './droplet.js';
import {basic,runCase,restComparison} from './cases.js';
import {equilibriumCases} from './equilibrium.js';
let paused=false;
onmessage=async({data:m})=>{
  if(m.pause!=null){paused=m.pause;return;}
  const send=data=>postMessage({...data,jobId:m.jobId});
  try{
    const rows=basic();
    const wet=m.mode==='wet';
    if(wet)rows.push(pressureReference());
    const cases=m.mode==='equilibrium'?equilibriumCases():
      m.mode==='rest-glass'||m.mode==='rest-tall'?[restComparison(m.mode.slice(5))]:wet?
      [60,90,120].flatMap(theta=>[drop(theta,false),drop(theta,true)]):
      ['glass','tall'].map(name=>runCase(name,m.mode==='df'?0:+m.mode,m.mode==='df'?'dfsph':'pbf'));
    if(m.mode!=='quick')for(const test of cases){
      for(;;){
        if(!paused){
          const step=test.next();
          if(step.done){rows.push(step.value);break;}
          send({rows:rows.map(row=>row.slice(0,3)),progress:step.value});
        }
        await new Promise(resolve=>setTimeout(resolve,paused?120:0));
      }
    }
    send({rows,done:true});
  }catch(e){send({error:e.message});}
};
