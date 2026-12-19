// 독립 메모리 세대에서 발행한 작업 번호로 두 계산 패스를 동기화한다.
import {kernel} from '../neighbors.js';
onmessage=async({data:{memory,module,rows,offsets,edges,id,count}})=>{
  const {exports}=await WebAssembly.instantiate(module,{env:{memory}});
  const ctrl=new Int32Array(memory.buffer,131072,16);
  let job=0;
  postMessage(true);
  for(;;){
    Atomics.wait(ctrl,0,job);
    job=Atomics.load(ctrl,0);
    const n=ctrl[2];
    exports.solve(ctrl[3],Math.floor(n*id/count),Math.floor(n*(id+1)/count),rows,offsets,edges,kernel);
    Atomics.store(ctrl,4+id,job);
    Atomics.add(ctrl,1,1);Atomics.notify(ctrl,1);
  }
};
