// 용기 조작과 실험 적용, 화면 아래 계측 패널을 생성한다.
import {openings} from './ports.js';
import { allNames, vessel, minHeight, world } from './vessels.js';

export const $=id=>document.getElementById('l-'+id);
export function homes(types){
  const pair=types.map((type,i)=>vessel(type,i?.08:-.08));
  const [a,b]=pair;
  if(b&&(a.shape||b.shape)){
    const gap=Math.max(.16,(a.bounds?.[3]??.05)-(b.bounds?.[0]??-.075)+.012);
    a.x=-gap/2;b.x=gap/2;
  }
  return pair;
}
export const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
export function target(c) {
  const a=clamp(c.a,-Math.PI,Math.PI);
  return {...c,a,x:clamp(c.x,-.18,.18),y:clamp(c.y,minHeight(c,a),.32),z:clamp(c.z,-.1,.1)};
}
export function inletFor(c){
  const port=openings(c).sort((a,b)=>b.normal[1]-a.normal[1])[0];
  const [x,y,z]=port?world(c,...port.center.map(v=>v/1000)):[c.x,c.y+c.H,c.z];
  const mm=x=>Math.round(x*1000)/1000;
  // 낮고 긴 바나나 컵은 기본 노즐 높이에서 바닥 충격으로 물방울이 튄다.
  // 닫힌 윗면은 입구보다 낙차가 작아야 옆 용기로 물이 튀지 않는다.
  const clearance=c.type==='banana'||c.type==='hourglass'?.09:.17;
  const gap=c.type==='hourglass'?14:35;
  // 뚜껑 중앙에 고이지 않도록 수직으로 세운 밀폐 용기는 바깥쪽 가장자리에 맞춘다.
  const edge=c.type==='hourglass'&&!c.rx&&!c.ry&&!c.a?Math.sign(x)*.029:0;
  return {nozzle:mm(clamp(x+edge,-.28,.28)),nozzleZ:mm(clamp(z,-.18,.18)),
    height:clamp(Math.ceil(1000*y+gap)/1000,clearance,.5)};
}
export function setup(){
  for(const [value,name] of Object.entries(allNames))$('type').add(new Option(name,value));
  $('tools').innerHTML=`
    <div class="l-row">
      <button id="l-pour" class="l-key" aria-pressed="false">물 붓기</button>
      <label title="0이면 중지할 때까지 급수합니다.">정량 <input id="l-dose" type="number" step="0.001" min="0" max="1000" value="0" aria-label="정량 급수량 mL, 0은 연속"> mL · 0은 연속</label>
      <label>급수 <input id="l-rate" type="range" min="5" max="100" step="5" value="50"><output id="l-rate-out">50 mL/s</output></label>
      <label>기울기 Z <input id="l-angle" type="range" min="-180" max="180" value="0"><output id="l-angle-out">0°</output></label>
      <button id="l-transfer">A → B 따르기</button>
      <button id="l-back">B → A 따르기</button>
      <button id="l-empty">비우기</button>
      <button id="l-home">제자리</button>
      <button id="l-play">일시정지</button>
      <button id="l-reset">초기화</button>
    </div>
    <p id="l-legend"></p><div id="l-meters"></div><p id="l-detail"></p>
    <p id="l-supply" hidden></p>
    <p id="l-constraint" role="alert"></p>
    <p id="l-note" role="status"></p>
    <details>
      <summary>용기와 수도꼭지</summary>
      <div class="l-row">
        <label>회전 X <input id="l-rx" type="range" min="-180" max="180" value="0"><output id="l-rx-out">0°</output></label>
        <label>회전 Y <input id="l-ry" type="range" min="-180" max="180" value="0"><output id="l-ry-out">0°</output></label>
        <label>조작 <select id="l-grip"><option value="move">이동</option><option value="tilt">회전 고리</option></select></label>
        <label>X <input type="number" id="l-x" min="-180" max="180" value="-80"></label>
        <label>Y <input type="number" id="l-y" min="0" max="320" value="4"></label>
        <label>Z <input type="number" id="l-z" min="-100" max="100" value="0"></label>
        <button id="l-move">위치 적용</button>
        <label><input id="l-align" type="checkbox" checked> 급수 시작 시 선택한 컵에 맞춤</label>
        <label>노즐 Z <input id="l-depth" type="range" min="-180" max="180" value="0"></label>
        <label>노즐 X <input id="l-nozzle" type="range" min="-280" max="280" value="-80"></label>
        <label>높이 <input type="number" id="l-height" min="60" max="500" value="170"> mm</label>
        <button id="l-drain">받침대 배수</button>
      </div>
      <p>좌클릭 드래그로 이동 · Shift + 드래그로 기울이기 · Space 재생 전환 · 위치 단위 mm</p>
      <p>회전 고리 모드에서는 바닥 중심을 기준으로 X(빨강)는 위아래, Y(초록)와 Z(파랑)는 좌우로 끕니다. 양의 Z 기울기는 시계 방향입니다.</p>
    </details>
    <details id="l-comparison">
      <summary>용기와 해석기 독립 비교</summary>
      <p>두 용기에 각각 초기 A 설정량을 채우고 0.1초부터 90°까지 같은 속도로 기울입니다. CPU PBF로 1.05초씩 계산합니다. 해석기 비교는 현재 초기량에서 표면장력 0으로 0.5초 동안 정지 또는 급수를 시험합니다. 원래 장면은 보존됩니다.</p>
      <div class="l-row">
        <select id="l-basis" aria-label="비교 기준"><option value="volume">같은 부피</option><option value="fraction">같은 충전율</option><option value="boot">부츠 앞코 세 방향 · 150 mL</option></select>
        <button id="l-compare" class="l-key">비교 실행</button><button id="l-cancel" disabled>비교 중단</button>
        <span id="l-progress" role="status"></span>
      </div>
      <p id="l-boot-help" hidden>부츠 비교는 A·B 선택과 별개입니다. 5 mm로 150 mL를 채우고 앞코를 아래·옆·위로 놓아 3초 동안 60°까지 기울입니다. 각 6초를 해석하며 수 분 걸릴 수 있습니다.</p>
      <div id="l-results"></div>
    </details>
    <details id="l-options">
      <summary>실험 설정과 계산 장치</summary>
      <div class="l-row">
        <label>해석 <select id="l-model"><option value="pbf">단상 · PBF</option><option value="dfsph">DFSPH 실험</option>
          <option value="oil">물·기름 안정층</option><option value="inverse">물·기름 역전층</option>
          <option value="bubble">수중 기포</option><option value="neck">뒤집힌 병 · 물과 기체</option><option value="pockets">공기 포켓 · 특수 용기</option></select></label>
        <label>기체 사례 <select id="l-scenario"></select></label>
        <label>병 시험 <select id="l-neck">
          <option value="5">기본 병목 · 5 mm</option><option value="5w">넓은 병목 · 5 mm</option>
          <option value="2.5">기본 병목 · 2.5 mm (저속)</option><option value="2.5w">넓은 병목 · 2.5 mm (저속)</option>
        </select></label>
        <label>물 / 기체 밀도비 <select id="l-ratio"><option>10</option><option>100</option><option value="833.3333333333334">833 (공기)</option></select></label>
        <label>두 상 계면장력 <input id="l-tension" type="number" min="0" max=".15" step=".001" value="0"> N/m</label>
        <label>DFSPH 표면장력 <input id="l-sigma" type="number" min="0" max=".15" step=".001" value=".072"> N/m</label>
        <label>접촉각 <input id="l-theta" type="number" min="0" max="180" value="90">°</label>
        <label>반복 상한 <input id="l-limit" type="number" min="2" max="50" value="50"></label>
        <label>유체 <select id="l-fluid"><option value="water">물</option><option value="light">경량 시험액</option></select></label>
        <label>계산 모드 <select id="l-mode">
          <option value="legacy">기존 설정</option>
          <option value="realtime" selected>실시간 5 mm · 미검증</option>
          <option value="precision">정밀 4 mm · 미검증</option>
        </select></label>
        <label>장치 <select id="l-device"><option value="auto">자동</option><option value="cpu">CPU</option><option value="webgpu">WebGPU 혼합</option><option value="resident">WebGPU 상주 실험</option></select></label>
        <label>입자 간격 <select id="l-spacing"><option value="0">자동</option><option>5</option><option>4</option><option>2.5</option><option>2</option><option>1.5</option><option>1.25</option></select> mm</label>
        <label>초기 A <input id="l-fill" type="number" min="0" max="400" value="0"> mL</label>
        <label>재생 <select id="l-speed"><option value="1">1×</option><option value=".5">0.5×</option><option value=".25">0.25×</option></select></label>
        <label>수면 품질 <select id="l-quality"><option value="auto">자동</option><option value="0">절약</option><option value="1">일반</option><option value="2">고급</option></select></label>
        <label><input type="checkbox" id="l-review"> 양방향 경로 재검사 · CPU PBF (대량 이송 시 느림)</label>
        <button id="l-example">기존 100 mL 설정 불러오기</button>
        <button id="l-apply" class="l-key">새 실험 적용</button>
        <button id="l-remeasure">다시 측정</button>
      </div>
      <p id="l-mode-info" hidden></p>
      <p id="l-reason"></p>
    </details>`;
}
