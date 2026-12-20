// 독립 CPU 유출·젖음 시험의 원시 판정과 측정값을 JSON으로 출력한다.
import {drop} from '../src/simulation/liquid/droplet.js';
import {runCase} from '../src/simulation/liquid/cases.js';

function collect(generator){
  let current;
  do current=generator.next();while(!current.done);
  const [label,display,passed,data]=current.value;
  console.log(JSON.stringify({label,display,passed,data}));
}
const [mode,type='glass',hz='1',spacing='5',passes='4',smoothing='.18',start='fixed',rim='0',gap=String(Number(spacing)/2)]=process.argv.slice(2);
if(mode==='wet'){
  for(const lineStress of [false,true])for(const theta of [60,90,120])collect(drop(theta,lineStress));
}else if(mode==='wall'){
  for(const volumeMap of [false,true])collect(runCase(type,0,'pbf',{volumeMap}));
}else if(mode==='tilt'){
  const [rate,mm,iterations,smooth]=[hz,spacing,passes,smoothing].map(Number);
  if(!['fixed','settled'].includes(start)||!(Number(rim)>=0&&Number(rim)<=3&&Number(gap)>0&&Number(gap)<=mm)||
    !['glass','tall'].includes(type)||![.5,1].includes(rate)||![5,4,2.5,2].includes(mm)||
    !Number.isInteger(iterations)||iterations<1||iterations>12||!(smooth>=0&&smooth<=1))throw RangeError('허용되지 않은 시험 조건');
  collect(runCase(type,rate,'pbf',{d:mm/1000,iterations,smooth,wait:start==='settled',rimRadius:Number(rim)/1000,clearance:Number(gap)/1000}));
}else throw Error('wet, wall 또는 tilt [glass|tall] [1|0.5] [5|4|2.5|2] [보정 횟수] [감쇠] [fixed|settled] [입술 반경 mm] [접촉 거리 mm]를 입력하세요.');
