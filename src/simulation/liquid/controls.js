// 용기 조작과 실험 적용, 화면 아래 계측 패널을 생성한다.
import { names, vessel, minHeight } from './vessels.js';

export const $=id=>document.getElementById('l-'+id);
export const homes=types=>types.map((type,i)=>vessel(type,i?.08:-.08));
export const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
export function target(c) {
  const a=clamp(c.a,-Math.PI,Math.PI);
  return {...c,a,x:clamp(c.x,-.18,.18),y:clamp(c.y,minHeight(c,a),.32),z:clamp(c.z,-.1,.1)};
}
export function setup(){
  for(const [value,name] of Object.entries(names))$('type').add(new Option(name,value));
  $('tools').innerHTML=`
    <div class="l-row">
      <button id="l-pour" class="l-key" aria-pressed="false">물 붓기</button>
      <label>급수 <input id="l-rate" type="range" min="5" max="100" step="5" value="50"><output id="l-rate-out">50 mL/s</output></label>
      <label>기울기 <input id="l-angle" type="range" min="-180" max="180" value="0"><output id="l-angle-out">0°</output></label>
      <button id="l-transfer">A → B 따르기</button>
      <button id="l-back">B → A 따르기</button>
      <button id="l-empty">비우기</button>
      <button id="l-home">제자리</button>
      <button id="l-play">일시정지</button>
      <button id="l-reset">초기화</button>
    </div>
    <p id="l-legend"></p><div id="l-meters"></div><p id="l-detail"></p>
    <p id="l-note" role="status"></p>
    <details>
      <summary>용기와 수도꼭지</summary>
      <div class="l-row">
        <label>조작 <select id="l-grip"><option value="move">이동</option><option value="tilt">기울이기</option></select></label>
        <label>X <input type="number" id="l-x" min="-180" max="180" value="-80"></label>
        <label>Y <input type="number" id="l-y" min="0" max="320" value="4"></label>
        <label>Z <input type="number" id="l-z" min="-100" max="100" value="0"></label>
        <button id="l-move">위치 적용</button>
        <label>노즐 X <input id="l-nozzle" type="range" min="-170" max="170" value="-80"></label>
        <label>높이 <input type="number" id="l-height" min="60" max="360" value="170"> mm</label>
        <button id="l-drain">받침대 배수</button>
      </div>
      <p>좌클릭 드래그로 이동 · Shift + 드래그로 기울이기 · Space 재생 전환 · 위치 단위 mm</p>
    </details>
    <details id="l-options">
      <summary>실험 설정과 계산 장치</summary>
      <div class="l-row">
        <label>해석 <select id="l-model"><option value="pbf">단상 · PBF</option><option value="dfsph">DFSPH 실험</option>
          <option value="oil">물·기름 안정층</option><option value="inverse">물·기름 역전층</option>
          <option value="bubble">수중 기포</option><option value="neck">뒤집힌 병 · 물과 기체</option></select></label>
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
        <label>장치 <select id="l-device"><option value="auto">자동</option><option value="cpu">CPU</option><option value="webgpu">WebGPU</option></select></label>
        <label>입자 간격 <select id="l-spacing"><option value="0">자동</option><option>5</option><option>4</option><option>2.5</option><option>2</option><option>1.5</option><option>1.25</option></select> mm</label>
        <label>초기 A <input id="l-fill" type="number" min="0" max="400" value="100"> mL</label>
        <label>재생 <select id="l-speed"><option value="1">1×</option><option value=".5">0.5×</option><option value=".25">0.25×</option></select></label>
        <button id="l-apply" class="l-key">새 실험 적용</button>
        <button id="l-remeasure">다시 측정</button>
      </div>
      <p id="l-reason"></p>
    </details>`;
}
