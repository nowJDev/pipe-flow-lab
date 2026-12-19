// 길이 방향이 균일한 평판 채널을 한 단면으로 축약하고 일정한 압력 구배를 체적력으로 준다.
import { returning, stencil } from './wall.js';
import { directions, weights, opposite, collisionStep } from './lbm.js';

import { collisionRates } from './conditions.js';

export function channel(q,wall=q,solver={}) {
  const force=1e-5, height=11+2*q, nu=.1, omega=1/(.5+3*nu);
  const extended=solver.wallRule==='quadratic';
  const plan=stencil(wall,0,1,2,3,solver.wallRule);
  const rates=collisionRates(solver,1/omega);
  const collide=collisionStep(rates);
  const delta=new Float64Array(19), change=new Float64Array(19);
  let field=Array.from({length:12},()=>weights.slice());
  let u,load,body;
  for(let t=0;t<2400;t++) {
    const next=[];
    u=[];load=0;body=0;
    for(let y=0;y<12;y++) {
      const f=directions.map(([,dy],i)=>{
        const row=field[y-dy];
        const j=opposite[i];
        if(row) return row[i];
        const back=returning([field[y][j],field[y+dy][j],field[y+2*dy][j],field[y][i]],plan,0,extended);
        load+=(field[y][j]+back)*directions[j][0];
        return back;
      });
      const r=f.reduce((a,b)=>a+b,0);
      body+=force*r;
      const v=f.reduce((a,b,i)=>a+b*directions[i][0],0)/r;
      u.push(v+force/2);
      if(rates.collision!=='bgk'){
        const row=[];
        for(let i=0;i<19;i++) {
          const a=3*directions[i][0];
          delta[i]=weights[i]*r*(1+a*v+(.5*a*a-1.5)*v*v)-f[i];
        }
        collide(delta,change);
        for(let i=0;i<19;i++){
          const a=3*directions[i][0];
          row.push(f[i]+change[i]+weights[i]*r*force*(a+(.5*a*a-1.5)*(2*v+force)));
        }
        next.push(row);
        continue;
      }
      next.push(f.map((value,i)=>{
        const a=3*directions[i][0];
        const eq=x=>weights[i]*r*(1+a*x+(.5*a*a-1.5)*x*x);
        return value+omega*(eq(v)-value)+eq(v+force)-eq(v);
      }));
    }
    field=next;
  }
  const peak=force*height*height/(8*nu);
  const error=Math.max(...u.map((v,i)=>Math.abs(v/peak-4*(i+q)*(height-i-q)/height**2)));
  return {error,load,body,imbalance:Math.abs(load-body)/body};
}
