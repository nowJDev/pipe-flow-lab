// 빈 영역에서 균일 유동·전단층·이동 와류가 국소 격자 경계를 통과할 때의 오차를 측정한다.
import { domain } from '../src/simulation/flow/domain.js';
import { connect, gpuLattice } from '../src/simulation/flow/webgpu.js';
import { multigrid } from '../src/simulation/flow/multigrid.js';
import { planBlocks, levelsAt } from '../src/simulation/flow/blocks.js';
import { directions, weights, U } from '../src/simulation/flow/lbm.js';
import { interpolate } from '../src/simulation/flow/sample.js';

function box(d) {
  return domain(null,270,d,{dims:[3*d,2.5*d,2.5*d],offset:[d/2,.75*d,.75*d]});
}

export function initialField(g,type,population='raw',shiftD=0) {
  const f=new Float32Array(g.size*19);
  for(let k=0;k<g.size;k++) {
    const [x,y,z]=g.world(k%g.nx,Math.floor(k/g.nx)%g.ny,Math.floor(k/(g.nx*g.ny)));
    const a=x+.32-shiftD;
    const twist=.08*Math.exp(-(a*a+y*y+z*z)/.045);
    const vx=U+(type==='shear'?.008*Math.tanh(y/.15):-y*twist);
    const vy=type==='shear'?0:a*twist;
    for(let j=0;j<19;j++) {
      const t=3*(vx*directions[j][0]+vy*directions[j][1]);
      f[j*g.size+k]=weights[j]*((population==='shifted'?0:1)+t+.5*t*t-1.5*(vx*vx+vy*vy));
    }
  }
  return f;
}

export async function checkExchange({solver={},schemaVersion='3.0',reduceFlux=false,shiftD=0,expand=false}={}) {
  const gpu=await connect();
  try {
    return await measure(gpu,{solver,schemaVersion,reduceFlux,shiftD,expand});
  } finally {gpu.device.destroy();}
}

async function measure(gpu,{solver,schemaVersion,reduceFlux,shiftD,expand}) {
    const rows=[];
    const cfg={solver,schemaVersion,reduceFlux,ramp:0,maxSteps:100};
    for(const type of ['uniform','shear','vortex']) {
      // 자식 영역만 넓히는 경우와 초기 와류 중심만 반 셀 옮기는 경우를 분리한다.
      const focus=expand&&type!=='uniform'?{selected:1,d:32,lo:[-14,-14,-14],hi:[18,18,18]}:undefined;
      const grids=planBlocks(box(16),[],type==='uniform'?128:32,{focus});
      const sim=await multigrid(gpu,grids,cfg);
      let reference;
      try {
        if(type!=='uniform') {
          reference=await gpuLattice(gpu,box(32),{solver,ramp:0,maxSteps:200});
          for(const level of [...sim.levels,reference])
            gpu.device.queue.writeBuffer(level.populations[0],0,initialField(level.grid,type,solver.population,shiftD));
          await reference.advance(0,200);
        }
        for(let step=0;step<100;step+=10) await sim.advance(step,step+10,false,step===90);
        let peak=0,mass=0,volume=0;
        for(const {grid:g,velocity:v,rho} of sim.levels) {
          const cell=1/g.D**3;
          g.active.forEach((flag,k)=>{
            if(!flag) return;
            mass+=cell*rho[k];
            volume+=cell;
            peak=Math.max(peak,Math.hypot(v[3*k]-U,v[3*k+1],v[3*k+2]));
          });
        }
        let error=0,pressure=0,count=0;
        if(reference) for(let i=-24;i<=24;i++) for(let j=-16;j<=16;j++) {
          const p=[i/32,j/32,0];
          const grid=levelsAt(grids,p);
          const local=sim.levels[grids.indexOf(grid)];
          const sample=l=>interpolate(l.grid,l.velocity,l.grid.local(...p),3);
          const u=sample(local),v=sample(reference);
          if(!u||!v) continue;
          error+=u.reduce((sum,x,k)=>sum+(x-v[k])**2,0);
          const density=l=>interpolate(l.grid,l.rho,l.grid.local(...p),1)[0];
          pressure=Math.max(pressure,Math.abs(density(local)-density(reference))/3);
          count++;
        }
        if(type==='uniform' && (peak>1e-5 || Math.abs(mass/volume-1)>1e-5)) throw Error('균일장 보존 실패');
        if(reference && !count) throw Error('공통 표본 없음');
        rows.push({type,mass:mass/volume,peak,count,rms:count?Math.sqrt(error/count):null,
          pressure,flux:sim.interfaceFluxError,balance:sim.interfaceBalance});
      } finally {
        reference?.dispose();
        sim.dispose();
      }
    }
    return rows;
}

// Chrome 개발 서버에서 같은 장치의 수치 후보를 순차 실행한다. 자동 채택을 위한 성능 시험과 구분한다.
export async function checkTransferModes(){
  const gpu=await connect();
  const rows=[];
  try {
    const solverList=[{}, {population:'shifted'}, {collision:'trt'}, {collision:'trt',lambda:.25},
      {population:'shifted',collision:'trt'}, {collision:'mrt',rates:{bulk:1.2,third:1.2,fourth:1.2}}];
    const runs=solverList.map(solver=>({solver,reduceFlux:true}));
    for(const controls of [{shiftD:0.5/32},{expand:true},{reduceFlux:false}])
      runs.push({solver:{population:'shifted'},reduceFlux:true,...controls});
    for(const config of runs) {
      const settings={schemaVersion:'4.0',shiftD:0,expand:false,...config};
      const result=await measure(gpu,settings);
      rows.push({...settings,result});
    }
    return rows;
  } finally { gpu.device.destroy(); }
}
