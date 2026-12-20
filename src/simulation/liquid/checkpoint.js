// 완료되지 않은 GPU 쓰기는 호스트의 마지막 승인 상태에 반영하지 않는다.
import {finish} from './particles.js';
export function commitStep(s,next,previous,cancelled){
  if(cancelled||s.step!==previous||next.step!==previous+1)return false;
  Object.assign(s,next);
  return true;
}
export function acceptGPU(s,result,dt,previous){
  if(s.step!==previous)throw Error('이전 작업의 GPU 응답');
  for(let i=0;i<s.n*8;i++)if(!Number.isFinite(result[i]))throw Error('GPU 수치 오류');
  for(let i=0;i<s.n;i++){
    const k=8*i;
    s.x[i]=result[k];s.y[i]=result[k+1];s.z[i]=result[k+2];s.rho[i]=result[k+3];
    s.u[i]=result[k+4];s.v[i]=result[k+5];s.w[i]=result[k+6];
  }
  const accepted={...s};
  finish(accepted,dt);
  if(!commitStep(s,accepted,previous,false))throw Error('GPU 승인 순서 오류');
}

// 급수 잔여량과 용기 자세도 재시도 전 시점으로 되돌린다.
export async function retryStep(s,prepare,solve){
  if(s.model!=='dfsph'){
    const dt=prepare(s);await solve(s,dt);return dt;
  }
  const saved={};
  for(const k of ['n','dose','blockedUntil','cap','compression','requestedMl','obstacle','step','time','maxSpeed','created','serial','remainder','cursor','block','unsent','pour'])saved[k]=s[k];
  const pose=structuredClone({action:s.action,cups:s.cups,targets:s.targets});
  const arrays=s.backup??={};
  for(const k of ['x','y','z','u','v','w','rho']){
    arrays[k]??=new Float32Array(s.capacity);
    arrays[k].set(s[k].subarray(0,s.n));
  }
  function restore(){
      s.inv.place.fill(0,saved.n,s.n);
      Object.assign(s,saved,structuredClone(pose));
      for(const k in arrays)s[k].set(arrays[k].subarray(0,s.n));
  }
  for(let i=0;i<=2;i++){
    if(i)restore();
    const dt=prepare(s,2**-i);
    try{await solve(s,dt);}
    catch(e){
      restore();
      if(e.retryCPU){i--;continue;}
      throw e;
    }
    s.df.retries=i;
    if(!s.df.failed)return dt;
  }
  restore();
  throw Error('DFSPH 미수렴 · 3회 시도 후 '+s.step+'스텝 복원 · 밀도 '+(s.df.volume?.mean??'미측정')+' · 발산 '+(s.df.divergence?.mean??'미측정'));
}
