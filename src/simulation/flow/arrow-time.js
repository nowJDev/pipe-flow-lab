// 유입 대비 속력과 길이로 구간별 통과 시간을 계산한다.
export const densities={108:[6,3],216:[6,6],320:[8,5],600:[10,6]};
export function timelines({lineOffsets:o,linePositions:p,lineSpeedRatio:r},relative){
  return Array.from({length:o.length-1},(_,i)=>{
    const start=o[i],n=o[i+1]-start;
    if(n<2)return null;
    const t=new Float64Array(n);
    for(let j=1;j<n;j++){
      const a=start+j-1,k=3*a;
      const d=Math.hypot(p[k+3]-p[k],p[k+4]-p[k+1],p[k+5]-p[k+2]);
      const dt=relative&&r ? d*6.5/(6*r[a]) : 6.5/(n-1);
      t[j]=t[j-1]+(d>0&&Number.isFinite(dt)&&dt>0?dt:0);
    }
    if(!(t.at(-1)>0))return null;
    if(!relative||!r){
      const total=t.at(-1);
      for(let j=1;j<n;j++)t[j]=t[j]/total*6.5;
    }
    return t;
  });
}
export function positionAt(t,seconds){
  let a=0,b=t.length-1;
  while(b-a>1){
    const mid=(a+b)>>1;
    if(t[mid]<=seconds)a=mid;
    else b=mid;
  }
  return a+(seconds-t[a])/(t[b]-t[a]);
}
