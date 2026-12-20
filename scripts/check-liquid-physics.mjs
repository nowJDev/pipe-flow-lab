// 독립 CPU 유출·젖음 시험의 원시 판정과 측정값을 JSON으로 출력한다.
import {drop,pressureTrial} from '../src/simulation/liquid/droplet.js';
import {restComparison,runCase} from '../src/simulation/liquid/cases.js';
import {equilibriumCases} from '../src/simulation/liquid/equilibrium.js';
import {runCylinder} from '../src/simulation/liquid/cylinder.js';

function collect(generator,strict=false){
  let current;
  do current=generator.next();while(!current.done);
  const [label,display,passed,data]=current.value;
  console.log(JSON.stringify({label,display,passed,data}));
  if(strict&&passed!==true)process.exitCode=1;
  return data;
}
const [mode,type='glass',hz='1',spacing='5',passes='4',smoothing='.18',start='fixed',rim='0',gap=String(Number(spacing)/2)]=process.argv.slice(2);
if(mode==='rest'){
  if(!['glass','tall'].includes(type))throw RangeError('정밀 수조 조건 오류');
  collect(restComparison(type),true);
}else if(mode==='equilibrium'){
  for(const trial of equilibriumCases())collect(trial,true);
  for(const name of ['glass','tall'])for(const rate of [0,.5,1])
    for(const d of [.004,.003,.0025])collect(runCylinder(name,rate,d),true);
}else if(mode==='pressure'){
  for(const radius of [.005,.010,.020])for(const sigma of [0,.072])console.log(JSON.stringify(pressureTrial(radius,.00125,sigma)));
}else if(mode==='wet'){
  for(const lineStress of [false,true])for(const theta of [60,90,120])collect(drop(theta,lineStress));
}else if(mode==='wall'){
  for(const mm of spacing==='all'?[5,4,3,2.5]:[Number(spacing)]){
    if(![5,4,3,2.5].includes(mm)||!['glass','tall'].includes(type))throw RangeError('정지 수조 조건 오류');
    const d=mm/1000,baseline=collect(runCase(type,0,'pbf',{d}));
    for(const mapResolution of [4,8])collect(runCase(type,0,'pbf',{d,volumeMap:true,mapResolution,baselineBias:baseline?.bias?.[0]}));
  }
}else if(mode==='tilt'){
  const [rate,mm,iterations,smooth]=[hz,spacing,passes,smoothing].map(Number);
  if(!['fixed','settled'].includes(start)||!(Number(rim)>=0&&Number(rim)<=3&&Number(gap)>0&&Number(gap)<=mm)||
    !['glass','tall'].includes(type)||![.5,1].includes(rate)||![5,4,3,2.5,2].includes(mm)||
    !Number.isInteger(iterations)||iterations<1||iterations>12||!(smooth>=0&&smooth<=1))throw RangeError('허용되지 않은 시험 조건');
  collect(runCase(type,rate,'pbf',{d:mm/1000,iterations,smooth,wait:start==='settled',rimRadius:Number(rim)/1000,clearance:Number(gap)/1000}));
}else throw Error('rest, equilibrium, pressure, wet, wall 또는 tilt [glass|tall] [1|0.5] [5|4|2.5|2] [보정 횟수] [감쇠] [fixed|settled] [입술 반경 mm] [접촉 거리 mm]를 입력하세요.');
