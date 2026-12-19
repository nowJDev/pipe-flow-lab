// 계산식, 기호와 평문을 함께 제공하고 수식별로 렌더링 오류를 격리한다.
import { showValues } from './values.js';
import { el } from './dom.js';

const formulas = {
  range: {
    question: '소스 양쪽으로 얼마나 멀리 퍼질까요?',
    tex: String.raw`\begin{gathered}\frac{\partial T}{\partial t}=\alpha\frac{\partial^2 T}{\partial s^2}\\ s_0=uL,\quad a=r s_0,\quad b=r(L-s_0)\end{gathered}`,
    plain: '온도의 시간 변화율 = α × 길이 방향의 두 번째 미분. 소스 s₀ = uL, 왼쪽 a = r s₀, 오른쪽 b = r(L − s₀).',
    variables: ['s와 L은 호길이와 전체 길이(m)', 'u와 r은 소스 위치와 범위의 비율', 'α는 열확산계수(m²/s)'],
  },
  series: {
    question: '시간이 지나면 어떤 모양이 될까요?',
    tex: String.raw`q(x,\tau)=1-x-\sum_{n=1}^{\infty}\frac{2\sin(n\pi x)}{n\pi}\exp(-n^2\pi^2\tau)`,
    plain: 'q = 1 − x − Σ[2 sin(nπx) exp(−n²π²τ) / (nπ)], n은 1부터 무한대까지입니다.',
    variables: ['x는 한쪽 구간에서 소스까지의 거리 비율', 'τ는 무차원 시간', '마지막 축 방향 값은 q = 1 − x입니다. 길이가 0인 구간은 제외합니다.'],
  },
  local: {
    question: '한 셀이 이웃에게서 얼마를 받을까요?',
    tex: String.raw`Q_i^{n+1}=Q_i^n+\Delta t\left[D_s\sum_{j}w_{ij}(Q_j^n-Q_i^n)-\beta(Q_i^n-Q_0)\right]`,
    plain: '다음 Q = 현재 Q + Δt × [Dₛ Σ wᵢⱼ(Qⱼ − Qᵢ) − β(Qᵢ − Q₀)].',
    variables: ['Q와 Q₀는 현재값과 기준값(°C 또는 bar)', 'Dₛ는 표면 확산계수(m²/s), β는 감쇠율(1/s)', 'w는 공유 면 길이를 셀 면적과 이웃 거리의 곱으로 나눈 값(1/m²)'],
  },
  bgk: {
    question: '19개의 분포로 속도를 어떻게 구할까요?',
    tex: String.raw`\begin{gathered}\rho_{\rm lat}=\sum_{i=0}^{18} f_i\\ \mathbf{u}_{\rm lat}=\frac{\sum_i f_i\mathbf{c}_i}{\rho_{\rm lat}}\\ f_i^*=f_i+\omega(f_i^{eq}-f_i)\end{gathered}`,
    plain: '격자 밀도 = Σ fᵢ, 격자 속도 = Σ(fᵢ cᵢ) / 격자 밀도, 충돌 후 분포 = fᵢ + ω(평형 분포 − fᵢ).',
    variables: ['f와 c는 이동·반사 후 분포와 격자 방향', 'ω = 1/τ는 완화율', '가속 중에는 평형 분포의 변화도 더합니다. 격자 속도와 실제 풍속은 단위가 다릅니다.'],
  },
  pressure: {
    question: '풍속과 표면 압력차는 어떻게 연결될까요?',
    tex: String.raw`\begin{gathered}\nu=\mu/\rho\\ Re_D=VD/\nu\\ q_\infty=\rho V^2/2\\ C_p=(p-p_{\rm ref})/q_\infty\end{gathered}`,
    plain: 'ν = μ/ρ, Re = VD/ν, 동압 q∞ = ρV²/2, 압력계수 Cp = (압력 − 기준 압력) / 동압.',
    variables: ['μ는 점성계수(Pa·s), ρ는 밀도(kg/m³), ν는 동점성계수(m²/s)', 'V는 풍속(m/s), D는 기준 길이(m)', '선택점 압력차(Pa)는 색 범위로 자르기 전의 Cp에 동압을 곱합니다.'],
  },
  force: {
    question: '물체 전체가 받는 힘은 얼마일까요?',
    tex: String.raw`\begin{gathered}\mathbf{J}_i=(f_{\rm out}+f_{\rm back})\mathbf{c}_i\\ C_d=\frac{F_D}{q_\infty A},\quad C_l=\frac{F_L}{q_\infty A}\\ C_s=\frac{F_S}{q_\infty A},\quad C_m=\frac{\mathbf{M}\cdot\mathbf{e}_S}{q_\infty A L}\end{gathered}`,
    plain: '벽의 운동량 J = (입사 분포 + 반사 분포) × 방향. Cd, Cl, Cs = 각 방향의 힘 / (동압 × A). Cm = 옆축 모멘트 / (동압 × A × L).',
    variables: ['D·L·S 축은 흐름·위·옆 방향', 'F는 힘(N), M은 모멘트(N·m)', 'A는 면적(m²), L은 모멘트 기준 길이(m). 표면 한 점의 Cp만으로 힘을 구할 수 없습니다.'],
  },
};

export function equationsFor(tab, mode) {
  const ids = tab === 'flow' ? ['bgk','pressure','force'] : mode === 'local' ? ['local'] : ['range','series'];
  return ids.map(id => ({ id, ...formulas[id] }));
}

export function typeset(math, tex) {
  try { return math.renderToString(tex, { displayMode: true, trust: false, throwOnError: true }); }
  catch { return null; }
}

async function enhance(box, eq, current) {
  try {
    const [{ default: math }] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')]);
    const markup = typeset(math, eq.tex);
    if (!current() || !box.isConnected || !markup) return;
    const formula = el('div', null, 'guide-scroll');
    formula.tabIndex = 0;
    formula.innerHTML = markup;
    box.prepend(formula);
    const fonts = await Promise.all(['Main','Math'].map(name =>
      document.fonts.load((name === 'Math' ? 'italic ' : '') + '16px KaTeX_' + name)));
    if (fonts.every(group => group.length)) box.querySelector('details').open = false;
  } catch { box.querySelector('details').open = true; }
}

export function mount(host, tab, current) {
  const values = el('div', null, 'guide-values');
  let mode;
  return { update(state) {
    const next = tab === 'flow' ? 'flow' : state.pipe?.settings.mode ?? 'full';
    showValues(values, state, tab);
    if (mode === next) return;
    mode = next;
    host.replaceChildren(values);
    for (const eq of equationsFor(tab, mode)) {
      const box = el('div', null, 'guide-equation');
      const details = el('details');
      details.open = true;
      details.append(el('summary', '글로 읽기'), el('p', eq.plain));
      box.append(details, el('p', eq.variables.join(' · ')));
      host.append(el('h4', eq.question), box);
      enhance(box, eq, current);
    }
  } };
}
