// 배관 표면과 D3Q19 방향, 국소 격자를 실제 해석과 독립적으로 조작한다.
import { directions, opposite, weights } from '../simulation/flow/lbm.js';
import { el, button, table } from './dom.js';

export const neighbors = (i,j) => [
  i ? [i-1,j] : null, i<127 ? [i+1,j] : null, [i,(j+63)%64], [i,(j+1)%64],
];
export const closest = source => source
  ? [Math.min(127,Math.floor(source.u*128)), Math.floor(source.v*64)%64] : [64,32];
export const lattice = directions.map((xyz,i) => ({ xyz, opposite:opposite[i], weight:weights[i] }));
export const face = (axis,sign) => directions.flatMap((v,i) => v[axis] === sign ? [i] : []);
export const levels = max => [16,32,64,128].filter(d => d<=max).map(d => ({d,steps:d/16}));

function svg(tag, attrs, text) {
  const item = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,v] of Object.entries(attrs)) item.setAttribute(key,v);
  if (text) item.textContent = text;
  return item;
}

function surface(host) {
  const panel = el('div',null,'guide-controls');
  const map = svg('svg',{viewBox:'0 0 480 250',role:'img','aria-label':'펼친 표면의 길이와 둘레 이웃'});
  const label = el('p');
  label.setAttribute('role','status');
  const note = el('p');
  const keys = ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'];
  let cell, version;
  function draw() {
    const [i,j] = cell;
    label.textContent = '선택 셀 (' + i + ', ' + j + ') · 길이 0~127 / 둘레 0~63';
    map.replaceChildren();
    const nearby = neighbors(i,j);
    for (let y=-2;y<=2;y++) for (let x=-2;x<=2;x++) {
      const index = [[-1,0],[1,0],[0,-1],[0,1]].findIndex(([a,b]) => a===x && b===y);
      const active = !x && !y, edge = index>=0 && !nearby[index];
      if (index<0 && (i+x<0 || i+x>127)) continue;
      const fill = active ? '#145b50' : edge ? '#ffedcf' : index<0 ? '#e7eeea' : x ? '#b6e8d5' : '#bfdff1';
      map.append(svg('rect',{x:96*(x+2)+2,y:50*(y+2)+2,width:92,height:46,rx:4,fill}));
      if (active || index>=0) map.append(svg('text',{x:240+x*96,y:130+y*50,'text-anchor':'middle',
        'font-size':15,fill:active?'white':'#183d35'},edge?'전달량 0':(i+x)+', '+((j+y+64)%64)));
    }
    nearby.forEach((point,n) => panel.children[n].disabled = !point);
  }
  function move(n) {
    const next = neighbors(...cell)[n];
    if (next) { cell = next; draw(); }
  }
  ['← 길이','길이 →','↑ 둘레','둘레 ↓'].forEach((name,i) => panel.append(button(name,()=>move(i))));
  panel.append(button('관 시작',()=>{cell[0]=0;draw();}),button('둘레 이음매',()=>{cell[1]=0;draw();}));
  panel.tabIndex = 0;
  panel.setAttribute('aria-label','방향키로 셀 이동');
  panel.onkeydown = e => {
    const n = keys.indexOf(e.key);
    if (n>=0) { e.preventDefault(); move(n); }
  };
  host.append(el('h4','원리 예시 · 어떤 셀이 이웃일까요?'),label,map,panel,note,
    el('p','청록색은 길이, 하늘색은 둘레 이웃입니다. 방향키로 움직여 보세요. 실제 소스는 보간에 쓰이는 최대 네 셀을 고정합니다.'));
  return { update({pipe}) {
    if (!pipe) return;
    const key = [pipe.jobId,pipe.field,pipe.revision,pipe.settings.mode].join('/');
    if (version === key) return;
    version = key;
    cell = closest(pipe.source);
    const {mode,base,peak,reach} = pipe.settings;
    const u = pipe.source?.u ?? .5;
    note.textContent = mode === 'local'
      ? '값이 큰 이웃은 선택 셀의 값을 높이고 작은 이웃은 낮춥니다. 기준값과의 차이에 비례해 손실이 생깁니다. 둘레는 순환하고 관 끝의 바깥 면은 닫혀 있습니다.'
      : '소스 ' + peak + '에서 왼쪽 ' + +(100*u*reach).toFixed(2) + '%, 오른쪽 ' + +(100*(1-u)*reach).toFixed(2)
        + '% 길이에 걸쳐 기준값 ' + base + '까지 내려갑니다. 소스가 관 끝이면 그 끝은 최댓값입니다.' + (pipe.source ? '' : ' 중앙 소스 예시입니다.');
    draw();
  } };
}

function select(label, entries, action) {
  const list = el('select');
  list.setAttribute('aria-label',label);
  entries.forEach((text,i) => list.add(new Option(text,i)));
  list.onchange = () => action(list.selectedIndex);
  return list;
}

function projection(host, model) {
  const image = svg('svg',{viewBox:'0 0 320 320',role:'img','aria-label':'D3Q19 평면 투영'});
  const {cos,sin} = Math;
  model.items.forEach(({xyz:[x,y,z]},i) => {
    const a = x*cos(model.yaw)+z*sin(model.yaw);
    const b = y*cos(model.pitch)-(z*cos(model.yaw)-x*sin(model.yaw))*sin(model.pitch);
    const cx=160+96*a, cy=160-96*b, color=model.color(i);
    image.append(svg('line',{x1:160,y1:160,x2:cx,y2:cy,stroke:color,'stroke-width':3}),
      svg('circle',{cx,cy,r:5,fill:color}));
  });
  host.replaceChildren(image);
}

function vectors(host,current) {
  const view = el('div',null,'guide-lattice');
  const panel = el('div',null,'guide-controls');
  const readout = el('p');
  readout.setAttribute('role','status');
  const weight = i => '1/' + Math.round(1/weights[i]);
  let selected=1, crossing=[], renderer, loading=false, fallback=false, visible=false, drag;
  const model = {
    items:lattice, yaw:-.55, pitch:.43,
    color:i => crossing.length ? crossing.includes(i) ? '#ffcc69' : '#6b9292'
      : i===selected ? '#ffcc69' : i===opposite[selected] ? '#fa8f7c' : '#8ad9c9',
    lost() {
      fallback=true;
      renderer?.dispose();
      renderer=null;
      projection(view,model);
    },
  };
  function draw(resize=false) {
    if (!visible) return;
    if (fallback) projection(view,model);
    else if (resize) renderer?.resize();
    else renderer?.draw();
  }
  async function show(active) {
    visible=active;
    if (!visible || loading) return;
    if (!renderer && !fallback) {
      loading=true;
      try {
        const {mountLattice}=await import('./lattice-view.js');
        if (current() && visible) renderer=mountLattice(view,model);
      } catch { fallback=true; }
      loading=false;
    }
    if (current()) draw(true);
  }
  const rotate = delta => { model.yaw+=delta; draw(); };
  const direction = select('격자 방향',directions.map((v,i)=>i+' · ('+v.join(', ')+')'),i=>{
    selected=i;
    side.selectedIndex=0;
    update();
  });
  direction.selectedIndex=selected;
  const side=select('통과하는 면',['방향 한 쌍','+x 면','−x 면','+y 면','−y 면','+z 면','−z 면'],update);
  function update() {
    const k=side.selectedIndex-1;
    crossing=k<0?[]:face(Math.floor(k/2),k%2?-1:1);
    readout.textContent = crossing.length ? '이 면을 통과하는 다섯 방향 · ' + crossing.join(', ')
      : '방향 '+selected+' ('+directions[selected].join(', ')+') · 반대 방향 '+opposite[selected]+' · 가중치 '+weight(selected);
    draw();
  }
  panel.append(direction,side,button('왼쪽 회전',()=>rotate(-.3)),button('오른쪽 회전',()=>rotate(.3)),
    button('정면 복귀',()=>{model.pitch=model.yaw=0;draw();}));
  view.onpointerdown=e=>{drag=[e.clientX,e.clientY];view.setPointerCapture(e.pointerId);};
  view.onlostpointercapture=()=>{drag=null;};
  view.onpointermove=e=>{
    if (!drag) return;
    model.yaw+=(e.clientX-drag[0])*.012;
    model.pitch+=(e.clientY-drag[1])*.012;
    drag=[e.clientX,e.clientY];
    draw();
  };
  const all=el('details');
  all.append(el('summary','19개 방향과 가중치 전체 보기'),
    table(['번호','벡터','반대 방향','가중치'],directions.map((v,i)=>[i,v.join(', '),opposite[i],weight(i)])));
  host.append(el('h4','원리 예시 · D3Q19의 19개 방향'),
    el('p','중심에 머무는 한 방향, 축 여섯 방향, 면 대각선 열두 방향입니다. x축은 유동 진행 방향입니다. 드래그로 회전하거나 면을 골라 보세요.'),
    view,panel,readout,el('p','노란색은 선택 방향, 주황색은 반대 방향입니다. 면을 고르면 그 면을 통과하는 방향만 노란색으로 표시합니다.'),all);
  update();
  const observer=new ResizeObserver(()=>draw(true));
  observer.observe(view);
  return { show, dispose() { visible=false; observer.disconnect(); renderer?.dispose(); } };
}

function grids(host) {
  const picture=el('div'), detail=el('p'), counts=el('div');
  const choice=select('최대 해상도',['국소 64셀','국소 128셀'],draw);
  function draw() {
    const max=choice.selectedIndex ? 128 : 64;
    const diagram=svg('svg',{viewBox:'0 0 560 284',role:'img','aria-label':'균일 격자와 중첩 격자의 비교 및 한 셀 확대'});
    function grid(cx,cy,size,n,fill) {
      const x=cx-size/2,y=cy-size/2;
      diagram.append(svg('rect',{x,y,width:size,height:size,fill}));
      let d='';
      for (let i=0;i<=n;i++) d+='M'+(x+i*size/n)+' '+y+'v'+size+'M'+x+' '+(y+i*size/n)+'h'+size;
      diagram.append(svg('path',{d,stroke:'#36786b','stroke-width':.7}));
    }
    grid(114,124,208,16,'#f0f6ee');
    for (const {d,steps} of levels(max)) grid(346,124,208/steps,16,d===16?'#f0f6ee':d===32?'#c0ecde':d===64?'#93dcc9':'#ffd994');
    grid(510,63,64,1,'#f0f6ee');
    grid(510,183,64,2,'#93dcc9');
    for (const [x,y,label] of [[114,260,'균일 16셀'],[346,260,'국소 '+max+'셀'],[510,20,'부모'],[510,136,'자식']])
      diagram.append(svg('text',{x,y,'font-size':17,'text-anchor':'middle',fill:'#194b41'},label));
    picture.replaceChildren(diagram);
    detail.textContent=levels(max).map(l=>l.d+'셀 × '+l.steps+'회').join(' → ')+'. 한 단계마다 셀 폭은 절반, 갱신은 두 배입니다. 부모 한 칸은 평면에서 네 칸, 공간에서 여덟 칸으로 나뉩니다. 같은 공간을 두 번 세지 않도록 덮인 부모 셀은 제외합니다.';
  }
  host.append(el('h4','원리 예시 · 국소 격자를 더 촘촘하게 만들면?'),choice,picture,detail,counts);
  draw();
  let last;
  return ({flow})=>{
    if (last===flow?.blockCounts) return;
    last=flow?.blockCounts;
    counts.replaceChildren();
    if (last?.length) counts.append(el('h4','현재 해석 · 셀 수'),table(['D','할당','활성'],last.map(g=>[g.D,g.allocated,g.active])),
      el('p','이 표의 셀 수만으로 실제 블록 위치를 알 수 없습니다.'));
  };
}

export function mount(host,tab,current) {
  if (tab==='pipe') return surface(host);
  return { ...vectors(host,current), update:grids(host) };
}
