// 준정적 원통과 대칭 액적만을 대상으로 한 시험을 CLI와 브라우저에서 같은 순서로 실행한다.
import {runCylinder} from './cylinder.js';
import {drop,sphereCase} from './droplet.js';

export function* equilibriumCases(){
  for(const type of ['glass','tall'])for(const rate of [0,1,.5])yield runCylinder(type,rate);
  for(const theta of [60,90,120])yield drop(theta,'cap');
  for(const radius of [.005,.010,.020])for(const sigma of [0,.072])yield sphereCase(radius,sigma);
}
