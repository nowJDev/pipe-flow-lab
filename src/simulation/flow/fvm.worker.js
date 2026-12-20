// 연구 격자별 WebGPU 압력 보정 시험을 전용 Worker에서 실행하고 장치를 정리한다.
import {solveFvmGpu} from './fvm-gpu.js';

self.onmessage=async({data:{mesh,conditions,options}})=>{
  let device;
  try{
    const adapter=await navigator.gpu?.requestAdapter();
    device=await adapter?.requestDevice();
    const {vendor,architecture,description}=adapter?.info??{};
    const result=await solveFvmGpu(device,mesh,conditions,options);
    self.postMessage({result,adapter:{vendor,architecture,description}});
  }catch(e){
    self.postMessage({result:{numericalStatus:'incomparable',reason:e.message}});
  }finally{device?.destroy();}
};
